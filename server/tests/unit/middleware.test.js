'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { scrub, escapeRegex } = require('../../src/middleware/sanitize');
const { rateLimit, MemoryStore } = require('../../src/middleware/rateLimit');
const { validate, rules } = require('../../src/middleware/validate');
const ApiError = require('../../src/utils/ApiError');
const { isAtLeast, isStaff, ROLES } = require('../../src/config/constants');

test('operator-shaped keys are stripped from request payloads', () => {
  const body = { email: { $ne: null }, password: { $gt: '' }, name: 'ok' };
  const removed = scrub(body, 'body');
  assert.deepEqual(body, { email: {}, password: {}, name: 'ok' });
  assert.deepEqual(removed.sort(), ['body.email.$ne', 'body.password.$gt'].sort());
});

test('dotted keys are stripped because Mongo reads them as paths', () => {
  const body = { 'user.role': 'admin', nested: { 'a.b': 1 } };
  scrub(body, 'body');
  assert.deepEqual(body, { nested: {} });
});

test('prototype pollution attempts are stripped', () => {
  const body = JSON.parse('{"__proto__": {"isAdmin": true}, "constructor": 1, "safe": 2}');
  scrub(body, 'body');
  assert.equal(body.safe, 2);
  assert.equal({}.isAdmin, undefined);
  assert.equal(Object.prototype.isAdmin, undefined);
});

test('legitimate values containing $ and . are untouched', () => {
  const body = { css: '.a { color: red }', js: 'const $ = 1; a.b.c();', price: '$5.00' };
  const removed = scrub(body, 'body');
  assert.deepEqual(removed, []);
  assert.equal(body.css, '.a { color: red }');
  assert.equal(body.js, 'const $ = 1; a.b.c();');
});

test('operators nested inside arrays are stripped', () => {
  const body = { filters: [{ $where: 'true' }, { name: 'ok' }] };
  scrub(body, 'body');
  assert.deepEqual(body.filters, [{}, { name: 'ok' }]);
});

test('scrub is depth-bounded and terminates on deeply nested input', () => {
  let deep = {};
  const root = deep;
  for (let i = 0; i < 200; i += 1) {
    deep.next = { $bad: 1 };
    deep = deep.next;
  }
  assert.doesNotThrow(() => scrub(root, 'body'));
});

test('escapeRegex neutralises pattern metacharacters', () => {
  assert.equal(escapeRegex('a.b*c'), 'a\\.b\\*c');
  assert.equal(escapeRegex('(a|b)+'), '\\(a\\|b\\)\\+');
  assert.equal(escapeRegex('x'.repeat(500)).length, 100);
});

function fakeExchange(ip = '1.2.3.4', user = null) {
  const headers = {};
  return {
    req: { ip, user, get: () => undefined },
    res: {
      setHeader: (name, value) => { headers[name] = value; },
      statusCode: 200,
      on: () => {},
    },
    headers,
  };
}

test('rate limiter allows requests under the limit and blocks over it', () => {
  process.env.RATE_LIMIT_ENABLED = 'true';
  const store = new MemoryStore(3600_000);
  const limiter = rateLimit({ name: 'test', windowMs: 60_000, max: 3, store });

  const errors = [];
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { req, res } = fakeExchange();
    limiter(req, res, (error) => errors.push(error));
  }
  assert.deepEqual(errors.slice(0, 3), [undefined, undefined, undefined]);
  assert.ok(errors[3] instanceof ApiError);
  assert.equal(errors[3].status, 429);
  store.stop();
});

test('rate limiter keys different clients separately', () => {
  process.env.RATE_LIMIT_ENABLED = 'true';
  const store = new MemoryStore(3600_000);
  const limiter = rateLimit({ name: 'test', windowMs: 60_000, max: 1, store });

  const results = [];
  for (const ip of ['1.1.1.1', '2.2.2.2', '1.1.1.1']) {
    const { req, res } = fakeExchange(ip);
    limiter(req, res, (error) => results.push(error?.status ?? 'ok'));
  }
  assert.deepEqual(results, ['ok', 'ok', 429]);
  store.stop();
});

test('rate limiter sets the standard headers', () => {
  process.env.RATE_LIMIT_ENABLED = 'true';
  const store = new MemoryStore(3600_000);
  const limiter = rateLimit({ name: 'test', windowMs: 60_000, max: 5, store });
  const { req, res, headers } = fakeExchange();
  limiter(req, res, () => {});
  assert.equal(headers['RateLimit-Limit'], '5');
  assert.equal(headers['RateLimit-Remaining'], '4');
  assert.ok(Number(headers['RateLimit-Reset']) > 0);
  store.stop();
});

test('an authenticated user is limited independently of their IP', () => {
  process.env.RATE_LIMIT_ENABLED = 'true';
  const store = new MemoryStore(3600_000);
  const limiter = rateLimit({ name: 'test', windowMs: 60_000, max: 1, store });

  const results = [];
  for (const user of [{ id: 'a' }, { id: 'b' }, { id: 'a' }]) {
    const { req, res } = fakeExchange('9.9.9.9', user);
    limiter(req, res, (error) => results.push(error?.status ?? 'ok'));
  }
  assert.deepEqual(results, ['ok', 'ok', 429]);
  store.stop();
});

function runValidator(schema, body) {
  const req = { body };
  let captured;
  validate(schema, 'body')(req, {}, (error) => { captured = error; });
  return { req, error: captured };
}

test('validator reports every problem at once, not just the first', () => {
  const { error } = runValidator(
    { name: rules.string({ required: true }), email: rules.email(), age: rules.number({ min: 18 }) },
    { email: 'nope', age: 5 },
  );
  assert.equal(error.status, 422);
  assert.equal(error.details.length, 3);
  assert.deepEqual(error.details.map((detail) => detail.field).sort(), ['age', 'email', 'name']);
});

test('validator trims, lowercases and coerces', () => {
  const { req, error } = runValidator(
    { email: rules.email(), count: rules.number({ integer: true }), flag: rules.boolean() },
    { email: '  USER@Example.COM ', count: '42', flag: 'true' },
  );
  assert.equal(error, undefined);
  assert.equal(req.body.email, 'user@example.com');
  assert.equal(req.body.count, 42);
  assert.equal(req.body.flag, true);
});

test('validator strips fields that are not in the schema', () => {
  const { req } = runValidator({ name: rules.string() }, { name: 'ok', role: 'admin', isAdmin: true });
  assert.deepEqual(req.body, { name: 'ok' });
});

test('password rule enforces length and composition', () => {
  assert.ok(runValidator({ p: rules.password() }, { p: 'short1' }).error);
  assert.ok(runValidator({ p: rules.password() }, { p: 'alllettersonly' }).error);
  assert.ok(runValidator({ p: rules.password() }, { p: '1234567890' }).error);
  assert.equal(runValidator({ p: rules.password() }, { p: 'Passw0rd123' }).error, undefined);
});

test('enum rule rejects values outside the allow-list', () => {
  const schema = { role: rules.string({ enum: ['student', 'ta'] }) };
  assert.ok(runValidator(schema, { role: 'admin' }).error);
  assert.equal(runValidator(schema, { role: 'ta' }).error, undefined);
});

test('array rule accepts a comma separated string and enforces bounds', () => {
  const { req } = runValidator({ tags: rules.array({ of: rules.string({ lowercase: true }) }) }, { tags: 'A, B , c' });
  assert.deepEqual(req.body.tags, ['a', 'b', 'c']);
  assert.ok(runValidator({ tags: rules.array({ maxItems: 2 }) }, { tags: [1, 2, 3] }).error);
});

test('role ranking orders privileges correctly', () => {
  assert.ok(isAtLeast(ROLES.ADMIN, ROLES.INSTRUCTOR));
  assert.ok(isAtLeast(ROLES.INSTRUCTOR, ROLES.TA));
  assert.ok(isAtLeast(ROLES.TA, ROLES.STUDENT));
  assert.ok(!isAtLeast(ROLES.STUDENT, ROLES.TA));
  assert.ok(!isAtLeast('nonsense', ROLES.STUDENT));

  assert.ok(isStaff(ROLES.TA) && isStaff(ROLES.INSTRUCTOR) && isStaff(ROLES.ADMIN));
  assert.ok(!isStaff(ROLES.STUDENT));
});

test('ApiError produces a stable, safe JSON body', () => {
  const error = ApiError.validation([{ field: 'a', message: 'is required' }]);
  assert.equal(error.status, 422);
  assert.equal(error.code, 'VALIDATION_ERROR');
  assert.deepEqual(error.toJSON().details, [{ field: 'a', message: 'is required' }]);
  assert.equal(ApiError.notFound().status, 404);
  assert.equal(ApiError.forbidden().code, 'FORBIDDEN');
});

test('sanitizeFilter neutralises untrusted operators but not mongoose.trusted ones', () => {
  const mongoose = require('mongoose');
  const sanitize = require('mongoose/lib/helpers/query/sanitizeFilter');

  const hostile = sanitize({ email: { $ne: null } });
  assert.deepEqual(hostile, { email: { $eq: { $ne: null } } });

  const ours = sanitize({ _id: mongoose.trusted({ $in: ['a', 'b'] }) });
  assert.deepEqual(ours._id.$in, ['a', 'b'], 'the operator must survive verbatim');
  assert.equal(ours._id.$eq, undefined, 'it must not be wrapped in $eq');

  assert.ok(sanitize({ title: /abc/i }).title instanceof RegExp);
});
