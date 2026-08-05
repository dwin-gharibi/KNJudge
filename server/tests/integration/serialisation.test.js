'use strict';

process.env.JUDGE_WORKER_TOKEN = process.env.JUDGE_WORKER_TOKEN || 'test-worker-token-0123456789abcdef';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { actor, makeExercise, makeTest } = require('../helpers/factory');
const settings = require('../../src/services/settings.service');
const { ROLES } = require('../../src/config/constants');

let app;

test.before(async () => {
  await db.start();
  app = createApp();
});
test.after(async () => db.stop());
test.beforeEach(async () => {
  await db.clear();
  settings.invalidate();
});

const LEAKS = [
  { pattern: /new ObjectId\(/, what: 'a Mongoose inspect dump' },
  { pattern: /"\$__"|"\$isNew"|"_doc"/, what: 'a Mongoose internal field' },
  { pattern: /\[object Object\]/, what: 'an object stringified by accident' },
  { pattern: /"passwordHash"/, what: 'a password hash' },
  { pattern: /"__v"/, what: 'the Mongoose version key' },
];

function assertClean(response, label) {
  const text = JSON.stringify(response.body);
  for (const { pattern, what } of LEAKS) {
    assert.ok(!pattern.test(text), `${label} leaked ${what}: ${text.slice(0, 400)}`);
  }
}

function assertIdsAreIds(value, label, path = '') {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertIdsAreIds(entry, label, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;

  for (const [key, entry] of Object.entries(value)) {
    const here = path ? `${path}.${key}` : key;

    const looksLikeAnIdField = key === 'id' || key === '_id'
      || /^(exercise|student|submission|test|author|actor|uploadedBy|owner|judgeJob|archive|starterAsset|solutionAsset|bundleAsset)$/.test(key);

    if (looksLikeAnIdField && typeof entry === 'string' && entry !== '') {
      assert.match(entry, /^[a-f0-9]{24}$/, `${label}: ${here} should be an id, got ${JSON.stringify(entry.slice(0, 120))}`);
    }
    assertIdsAreIds(entry, label, here);
  }
}

async function seedCourse() {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const student = await actor(app, ROLES.STUDENT, { name: 'دوین غریبی' });

  const exercise = await makeExercise({ author: instructor.model });
  await makeTest(exercise, { title: 'App exists', kind: 'html.element-exists', config: { selector: '#app' }, weight: 2 });
  await makeTest(exercise, {
    title: 'Card is flex',
    kind: 'css.declaration',
    config: { selector: '.card', property: 'display', mode: 'equals', value: 'flex' },
    weight: 3,
  });

  const page = '<!DOCTYPE html><html lang="en"><head><title>t</title></head>'
    + '<body><div id="app" class="card"></div></body></html>';

  const first = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: page, css: '.card { display: block; }' });
  const second = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: page, css: '.card { display: flex; }' });

  return {
    instructor,
    student,
    exercise,
    submissions: [first.body.data.submission, second.body.data.submission],
  };
}

test('every read endpoint returns ids that are ids, and leaks nothing', async () => {
  const { instructor, student, exercise, submissions } = await seedCourse();
  const admin = await actor(app, ROLES.ADMIN);

  const [latest, previous] = [submissions[1], submissions[0]];

  const routes = [
    [student, '/api/exercises'],
    [student, `/api/exercises/${exercise._id}`],
    [student, `/api/exercises/${exercise.slug}`],
    [student, `/api/exercises/${exercise._id}/tests`],
    [student, '/api/submissions/me'],
    [student, `/api/submissions/${latest.id}`],
    [student, `/api/submissions/${latest.id}/compare`],
    [student, `/api/submissions/${previous.id}/compare?against=${latest.id}`],
    [student, '/api/reports/me'],
    [student, '/api/reports/leaderboard'],
    [student, '/api/meta'],
    [student, '/api/settings'],
    [student, '/api/reports/public-stats'],
    [instructor, `/api/exercises/${exercise._id}/submissions`],
    [instructor, '/api/reports/exercises'],
    [instructor, '/api/reports/submissions'],
    [instructor, '/api/reports/users'],
    [instructor, '/api/reports/gradebook'],
    [admin, '/api/people'],
    [admin, '/api/roles'],
    [admin, '/api/groups'],
    [admin, '/api/admin/stats'],
    [admin, '/api/admin/users'],
    [admin, '/api/admin/audit-logs'],
    [admin, '/api/admin/settings'],
    [admin, '/api/judge/status'],
    [admin, '/api/judge/jobs'],
  ];

  for (const [agent, url] of routes) {
    const response = await agent.get(url);
    assert.equal(response.status, 200, `${url} returned ${response.status}: ${JSON.stringify(response.body).slice(0, 300)}`);
    assertClean(response, url);
    assertIdsAreIds(response.body.data, url);
  }
});

test('timestamps are ISO strings everywhere, not Date.toString()', async () => {
  const { student, submissions } = await seedCourse();

  const response = await student.get(`/api/submissions/${submissions[1].id}`);
  const seen = [];

  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== 'object') return;
    for (const [key, entry] of Object.entries(value)) {
      if (/At$|^timestamp$/.test(key) && typeof entry === 'string') seen.push([key, entry]);
      walk(entry);
    }
  };
  walk(response.body.data);

  assert.ok(seen.length > 0, 'no timestamps found — the test would pass vacuously');
  for (const [key, value] of seen) {
    assert.match(value, /^\d{4}-\d{2}-\d{2}T/, `${key} is not an ISO timestamp: ${value}`);
  }
});

test('a student never receives another student’s identifying data', async () => {
  const { exercise } = await seedCourse();
  const other = await actor(app, ROLES.STUDENT, { name: 'نگین شریفی', email: 'negin@example.com' });

  const page = '<!DOCTYPE html><html lang="en"><head><title>t</title></head><body><div id="app"></div></body></html>';
  await other.post(`/api/exercises/${exercise._id}/submissions`).send({ html: page });

  const onlooker = await actor(app, ROLES.STUDENT);
  for (const url of ['/api/submissions/me', '/api/reports/me', `/api/exercises/${exercise._id}`]) {
    const response = await onlooker.get(url);
    const text = JSON.stringify(response.body);
    assert.ok(!text.includes('negin@example.com'), `${url} leaked another student's email`);
    assert.ok(!text.includes('نگین شریفی'), `${url} leaked another student's name`);
  }

  const leaderboard = await onlooker.get('/api/reports/leaderboard');
  assert.ok(!JSON.stringify(leaderboard.body).includes('negin@example.com'),
    'the leaderboard must rank people without publishing their email');
});
