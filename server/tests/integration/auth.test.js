'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { makeUser, makeExercise, actor, DEFAULT_PASSWORD } = require('../helpers/factory');
const User = require('../../src/models/User');
const RefreshToken = require('../../src/models/RefreshToken');
const Submission = require('../../src/models/Submission');
const { ROLES, USER_STATUS } = require('../../src/config/constants');

let app;

test.before(async () => {
  await db.start();
  app = createApp();
});
test.after(async () => db.stop());
test.beforeEach(async () => db.clear());

test('registers a user and returns a session', async () => {
  const response = await request(app).post('/api/auth/register').send({
    name: 'Dwin Gharibi',
    email: 'Dwin@Example.com',
    password: 'Passw0rd123',
    studentId: '40012001',
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.ok, true);
  assert.equal(response.body.data.user.email, 'dwin@example.com', 'email should be normalised');
  assert.ok(response.body.data.accessToken);
  assert.equal(response.body.data.tokenType, 'Bearer');

  const cookies = response.headers['set-cookie'].join(';');
  assert.match(cookies, /HttpOnly/i);
  assert.ok(!JSON.stringify(response.body).includes('knjudge_rt='));
});

test('the very first account becomes an administrator, later ones do not', async () => {
  const first = await request(app).post('/api/auth/register')
    .send({ name: 'First', email: 'first@example.com', password: 'Passw0rd123' });
  assert.equal(first.body.data.user.role, ROLES.ADMIN);

  const second = await request(app).post('/api/auth/register')
    .send({ name: 'Second', email: 'second@example.com', password: 'Passw0rd123' });
  assert.equal(second.body.data.user.role, ROLES.STUDENT);
});

test('a self-registration cannot claim a privileged role', async () => {
  await makeUser({ role: ROLES.ADMIN, email: 'existing-admin@example.com' });

  const response = await request(app).post('/api/auth/register').send({
    name: 'Sneaky',
    email: 'sneaky@example.com',
    password: 'Passw0rd123',
    role: ROLES.ADMIN,
    isAdmin: true,
  });
  assert.equal(response.status, 201);
  assert.equal(response.body.data.user.role, ROLES.STUDENT);
});

test('the password is never stored in plain text and never returned', async () => {
  await request(app).post('/api/auth/register')
    .send({ name: 'Ali Karimi', email: 'a@example.com', password: 'Passw0rd123' });

  const stored = await User.findOne({ email: 'a@example.com' }).select('+passwordHash').lean();
  assert.ok(stored.passwordHash);
  assert.notEqual(stored.passwordHash, 'Passw0rd123');
  assert.match(stored.passwordHash, /^\$2[aby]\$\d{2}\$/, 'should be a bcrypt hash');
  assert.equal(stored.password, undefined);

  const listed = await User.findOne({ email: 'a@example.com' }).lean();
  assert.equal(listed.passwordHash, undefined, 'passwordHash must not be selected by default');
});

test('duplicate registration is rejected with a 409', async () => {
  await makeUser({ email: 'taken@example.com' });
  const response = await request(app).post('/api/auth/register')
    .send({ name: 'Bahar', email: 'taken@example.com', password: 'Passw0rd123' });
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'EMAIL_TAKEN');
});

test('registration validates every field and reports all problems together', async () => {
  const response = await request(app).post('/api/auth/register')
    .send({ name: 'x', email: 'not-an-email', password: 'short' });
  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  assert.deepEqual(
    response.body.error.details.map((detail) => detail.field).sort(),
    ['email', 'name', 'password'],
  );
});

test('logs in with correct credentials', async () => {
  const user = await makeUser({ email: 'login@example.com' });
  const response = await request(app).post('/api/auth/login')
    .send({ email: 'login@example.com', password: DEFAULT_PASSWORD });

  assert.equal(response.status, 200);
  assert.ok(response.body.data.accessToken);
  assert.equal(response.body.data.user.id, String(user._id));

  const refreshed = await User.findById(user._id);
  assert.ok(refreshed.lastLoginAt, 'lastLoginAt should be recorded');
});

test('a wrong password and an unknown account are indistinguishable', async () => {
  await makeUser({ email: 'known@example.com' });

  const wrongPassword = await request(app).post('/api/auth/login')
    .send({ email: 'known@example.com', password: 'Wr0ngPassword' });
  const unknownAccount = await request(app).post('/api/auth/login')
    .send({ email: 'nobody@example.com', password: 'Wr0ngPassword' });

  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownAccount.status, 401);
  assert.equal(wrongPassword.body.error.message, unknownAccount.body.error.message);
  assert.equal(wrongPassword.body.error.code, unknownAccount.body.error.code);
});

test('a NoSQL operator payload cannot bypass the login', async () => {
  await makeUser({ email: 'victim@example.com' });
  const response = await request(app).post('/api/auth/login')
    .send({ email: { $ne: null }, password: { $ne: null } });
  assert.ok(response.status === 401 || response.status === 422, `got ${response.status}`);
  assert.ok(!response.body.data?.accessToken);
});

test('repeated failures lock the account temporarily', async () => {
  await makeUser({ email: 'lock@example.com' });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await request(app).post('/api/auth/login').send({ email: 'lock@example.com', password: 'Wr0ngOne' });
  }
  const locked = await request(app).post('/api/auth/login')
    .send({ email: 'lock@example.com', password: DEFAULT_PASSWORD });
  assert.equal(locked.status, 429);
  assert.equal(locked.body.error.code, 'ACCOUNT_LOCKED');
});

test('a suspended account cannot sign in', async () => {
  await makeUser({ email: 'suspended@example.com', status: USER_STATUS.SUSPENDED });
  const response = await request(app).post('/api/auth/login')
    .send({ email: 'suspended@example.com', password: DEFAULT_PASSWORD });
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'ACCOUNT_SUSPENDED');
});

test('GET /api/auth/me requires and validates a token', async () => {
  const anonymous = await request(app).get('/api/auth/me');
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.error.code, 'NO_TOKEN');

  const garbage = await request(app).get('/api/auth/me').set('Authorization', 'Bearer not.a.token');
  assert.equal(garbage.status, 401);
  assert.equal(garbage.body.error.code, 'TOKEN_INVALID');

  const student = await actor(app, ROLES.STUDENT);
  const valid = await student.get('/api/auth/me');
  assert.equal(valid.status, 200);
  assert.equal(valid.body.data.user.id, String(student.model._id));
  assert.equal(valid.body.data.user.tokenVersion, undefined, 'tokenVersion must not leak to the caller');
});

test('a token revoked by a password change stops working on optional-auth routes too', async () => {
  const student = await actor(app, ROLES.STUDENT);

  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model, published: true });
  await Submission.create({
    exercise: exercise._id, student: student.model._id, revision: 1, score: 90,
    sources: { html: '<div></div>', css: '', javascript: '' },
  });

  const before = await student.get('/api/exercises');
  assert.equal(before.status, 200);
  const beforeItem = before.body.data.find((item) => item.id === String(exercise._id));
  assert.ok(beforeItem.myProgress, 'a valid token gets myProgress attached');

  await student.post('/api/auth/change-password')
    .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'BrandNew1Pass' });

  const after = await student.get('/api/exercises');
  assert.equal(after.status, 200);
  const afterItem = after.body.data.find((item) => item.id === String(exercise._id));
  assert.equal(afterItem.myProgress, undefined, 'a revoked token must not still personalise the response');
});

test('a refresh token rotates and the old one stops working', async () => {
  const user = await makeUser({ email: 'rotate@example.com' });
  const login = await request(app).post('/api/auth/login')
    .send({ email: user.email, password: DEFAULT_PASSWORD });
  const originalCookie = login.headers['set-cookie'];

  const first = await request(app).post('/api/auth/refresh').set('Cookie', originalCookie);
  assert.equal(first.status, 200);
  assert.ok(first.body.data.accessToken);

  const replay = await request(app).post('/api/auth/refresh').set('Cookie', originalCookie);
  assert.equal(replay.status, 401);
  assert.equal(replay.body.error.code, 'REFRESH_TOKEN_REVOKED');

  const stillValid = await request(app).post('/api/auth/refresh')
    .set('Cookie', first.headers['set-cookie']);
  assert.equal(stillValid.status, 401, 'reuse detection should revoke every session');
});

test('logout revokes the refresh token', async () => {
  const user = await makeUser({ email: 'logout@example.com' });
  const login = await request(app).post('/api/auth/login')
    .send({ email: user.email, password: DEFAULT_PASSWORD });
  const cookie = login.headers['set-cookie'];

  const logout = await request(app).post('/api/auth/logout')
    .set('Cookie', cookie)
    .set('Authorization', `Bearer ${login.body.data.accessToken}`);
  assert.equal(logout.status, 200);

  const afterLogout = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
  assert.equal(afterLogout.status, 401);

  const stored = await RefreshToken.findOne({ user: user._id });
  assert.ok(stored.revokedAt);
});

test('logging out without a session still succeeds', async () => {
  const response = await request(app).post('/api/auth/logout');
  assert.equal(response.status, 200);
});

test('changing the password invalidates existing sessions', async () => {
  const student = await actor(app, ROLES.STUDENT);

  const changed = await student.post('/api/auth/change-password')
    .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'BrandNewPass1' });
  assert.equal(changed.status, 200);

  const withOldToken = await student.get('/api/auth/me');
  assert.equal(withOldToken.status, 401);
  assert.equal(withOldToken.body.error.code, 'TOKEN_SUPERSEDED');

  const withNew = await request(app).post('/api/auth/login')
    .send({ email: student.model.email, password: 'BrandNewPass1' });
  assert.equal(withNew.status, 200);

  const withOld = await request(app).post('/api/auth/login')
    .send({ email: student.model.email, password: DEFAULT_PASSWORD });
  assert.equal(withOld.status, 401);
});

test('changing the password rejects a wrong current password', async () => {
  const student = await actor(app, ROLES.STUDENT);
  const response = await student.post('/api/auth/change-password')
    .send({ currentPassword: 'Wr0ngPassword', newPassword: 'BrandNewPass1' });
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_CURRENT_PASSWORD');
});

test('a user can update their own profile but not their role', async () => {
  const student = await actor(app, ROLES.STUDENT);
  const response = await student.patch('/api/auth/me')
    .send({ name: 'New Name', locale: 'en', role: ROLES.ADMIN });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.name, 'New Name');
  assert.equal(response.body.data.user.locale, 'en');
  assert.equal(response.body.data.user.role, ROLES.STUDENT, 'role must be ignored');
});

test('a suspended user is rejected mid-session', async () => {
  const student = await actor(app, ROLES.STUDENT);
  await User.updateOne({ _id: student.model._id }, { $set: { status: USER_STATUS.SUSPENDED } });

  const response = await student.get('/api/auth/me');
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'ACCOUNT_SUSPENDED');
});

test('active sessions are listable', async () => {
  const user = await makeUser({ email: 'sessions@example.com' });
  await request(app).post('/api/auth/login').send({ email: user.email, password: DEFAULT_PASSWORD });
  const second = await request(app).post('/api/auth/login').send({ email: user.email, password: DEFAULT_PASSWORD });

  const response = await request(app).get('/api/auth/sessions')
    .set('Authorization', `Bearer ${second.body.data.accessToken}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.sessions.length, 2);
});
