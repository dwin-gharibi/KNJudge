'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { actor, makeUser, makeExercise, makeTest } = require('../helpers/factory');
const Submission = require('../../src/models/Submission');
const Group = require('../../src/models/Group');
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

const request = require('supertest');

test('the public settings endpoint answers before sign-in', async () => {
  const response = await request(app).get('/api/settings');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.settings.branding.siteName, 'KNJudge');
  assert.equal(response.body.data.settings.auth.registrationMode, 'open');
});

test('the public subset never leaks the judging or worker configuration', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  await admin.patch('/api/admin/settings').send({
    judging: { maxConcurrentJobs: 99 },
    auth: { defaultRole: 'student', sessionIdleMinutes: 45 },
  });

  const response = await request(app).get('/api/settings');
  const payload = response.body.data.settings;

  assert.equal(payload.judging, undefined, 'judging must not be public');
  assert.equal(payload.grading, undefined, 'grading must not be public');
  assert.equal(payload.auth.defaultRole, undefined, 'the default role must not be public');
  assert.equal(payload.auth.sessionIdleMinutes, undefined);
  assert.ok(payload.branding.siteName);
  assert.ok(payload.auth.registrationMode);
});

test('/api/meta carries the same public subset and the judge catalogue', async () => {
  const response = await request(app).get('/api/meta');

  assert.equal(response.status, 200);
  assert.ok(response.body.data.settings.branding.siteName);
  assert.ok(Array.isArray(response.body.data.judges));
  const staticJudge = response.body.data.judges.find((judge) => judge.key === 'static');
  assert.equal(staticJudge.executesStudentCode, false);
  assert.equal(staticJudge.where, 'api');
});

test('an administrator reads and updates settings, and the change sticks', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const before = await admin.get('/api/admin/settings');
  assert.equal(before.status, 200);
  assert.ok(before.body.data.judges.length > 0, 'the form needs the judge list');
  assert.ok(before.body.data.roles.length > 0, 'the form needs the role list');

  const update = await admin.patch('/api/admin/settings').send({
    branding: { siteName: 'KN Web Lab', accentColour: '#1f8b3d' },
    grading: { latePenaltyPercentPerDay: 10 },
  });
  assert.equal(update.status, 200);
  assert.equal(update.body.data.settings.branding.siteName, 'KN Web Lab');
  assert.equal(update.body.data.settings.grading.latePenaltyPercentPerDay, 10);

  assert.equal(update.body.data.settings.auth.registrationMode, 'open');

  const reread = await admin.get('/api/admin/settings');
  assert.equal(reread.body.data.settings.branding.siteName, 'KN Web Lab');
});

test('a non-administrator cannot read or change settings', async () => {
  const student = await actor(app, ROLES.STUDENT);
  const ta = await actor(app, ROLES.TA);

  assert.equal((await student.get('/api/admin/settings')).status, 403);
  assert.equal((await ta.patch('/api/admin/settings').send({ branding: { siteName: 'x' } })).status, 403);
});

test('an accent colour that is not a colour is rejected', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const response = await admin.patch('/api/admin/settings')
    .send({ branding: { accentColour: 'red; background: url(//evil)' } });

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'VALIDATION_ERROR');
});

test('settings cannot be left with no judges enabled', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const empty = await admin.patch('/api/admin/settings').send({ judging: { enabledJudges: [] } });
  assert.equal(empty.status, 422);
  assert.equal(empty.body.error.code, 'NO_JUDGES');

  const unknown = await admin.patch('/api/admin/settings')
    .send({ judging: { enabledJudges: ['static', 'telepathy'] } });
  assert.equal(unknown.status, 422);
  assert.equal(unknown.body.error.code, 'UNKNOWN_JUDGE');
});

test('a default role that does not exist is refused', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const response = await admin.patch('/api/admin/settings').send({ auth: { defaultRole: 'wizard' } });

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'UNKNOWN_ROLE');
});

test('a settings change is recorded in the audit log with the fields that moved', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  await admin.patch('/api/admin/settings').send({
    grading: { latePenaltyPercentPerDay: 5, revealSolutionAfterPass: true },
  });

  await require('../../src/services/audit.service').flush();

  const log = await admin.get('/api/admin/audit-logs?action=settings.updated');
  assert.equal(log.status, 200);
  const entry = log.body.data[0];
  assert.ok(entry, 'the change should be recorded');
  assert.deepEqual(
    entry.meta.changed.sort(),
    ['grading.latePenaltyPercentPerDay', 'grading.revealSolutionAfterPass'],
  );
});

const { createZip } = require('../../src/lib/archive/zip');

async function uploadZip(agent, purpose, files, filename = 'bundle.zip') {
  const response = await agent
    .post('/api/assets')
    .field('purpose', purpose)
    .attach('file', createZip(files), { filename, contentType: 'application/zip' });

  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data;
}

async function uploadBundle(agent) {
  const asset = await uploadZip(agent, 'judge-bundle', { 'suite.test.js': 'test("x", () => {});' });
  return asset.id;
}

test('an exercise cannot be authored with a judge the instance has disabled', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  await admin.patch('/api/admin/settings').send({ judging: { enabledJudges: ['static'] } });

  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const bundle = await uploadBundle(instructor);
  const response = await instructor.post('/api/exercises').send({
    title: 'Runs a Jest suite',
    judge: { type: 'jest', config: { bundleAsset: bundle } },
  });

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'JUDGE_DISABLED');
  assert.deepEqual(response.body.error.details.enabled, ['static']);
});

test('a judge bundle pointing at the wrong kind of upload is refused', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);

  const solution = await uploadZip(instructor, 'exercise-solution', { 'index.html': '<p>answers</p>' });

  const response = await instructor.post('/api/exercises').send({
    title: 'Sneaky',
    judge: { type: 'jest', config: { bundleAsset: solution.id } },
  });

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'ASSET_WRONG_PURPOSE');
});

test('a starter archive is attached to the exercise that uses it', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const starter = await uploadZip(instructor, 'exercise-starter', {
    'index.html': '<!DOCTYPE html><html lang="fa"><body><div id="app"></div></body></html>',
    'README.md': '# پروژهٔ شروع',
  }, 'init.zip');

  const created = await instructor.post('/api/exercises').send({
    title: 'Build from the starter',
    submissionMode: 'upload',
    starterAsset: starter.id,
  });

  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.exercise.starterAsset, starter.id);
  assert.equal(created.body.data.exercise.submissionMode, 'upload');

  const Asset = require('../../src/models/Asset');
  const stored = await Asset.findById(starter.id);
  assert.equal(stored.attached, true, 'an attached asset must survive the orphan sweep');
  assert.equal(String(stored.exercise), created.body.data.exercise.id);
});

test('a starter archive can be detached by sending null', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const starter = await uploadZip(instructor, 'exercise-starter', { 'index.html': '<p>hi</p>' });

  const created = await instructor.post('/api/exercises')
    .send({ title: 'Detachable', starterAsset: starter.id });
  const id = created.body.data.exercise.id;

  const cleared = await instructor.patch(`/api/exercises/${id}`).send({ starterAsset: null });

  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.data.exercise.starterAsset, null, 'an explicit null must clear it');
});

test('an unknown judge type is refused with a distinct code', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);

  const response = await instructor.post('/api/exercises')
    .send({ title: 'Graded by vibes', judge: { type: 'vibes' } });

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'UNKNOWN_JUDGE');
});

test('a judge missing a required field reports which field', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);

  const response = await instructor.post('/api/exercises')
    .send({ title: 'Incomplete Cypress', judge: { type: 'cypress', config: {} } });

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'INVALID_JUDGE_CONFIG');
  assert.ok(response.body.error.details.errors.length > 0);
  assert.ok(response.body.error.details.errors[0].field);
});

test('the judge configuration is served to staff but never to students', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const bundle = await uploadBundle(instructor);
  const created = await instructor.post('/api/exercises').send({
    title: 'Jest graded',
    judge: { type: 'jest', config: { bundleAsset: bundle, testMatch: 'tests/secret-answers.test.js' } },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.exercise.judge.config.testMatch, 'tests/secret-answers.test.js');

  const id = created.body.data.exercise.id;
  await instructor.post(`/api/exercises/${id}/tests`).send({
    title: 'exists', kind: 'html.element-exists', config: { selector: 'body' },
  });
  await instructor.patch(`/api/exercises/${id}/publish`).send({ published: true });

  const student = await actor(app, ROLES.STUDENT);
  const seen = await student.get(`/api/exercises/${id}`);

  assert.equal(seen.status, 200);
  assert.equal(seen.body.data.exercise.judge.type, 'jest', 'students may know how they are judged');
  assert.equal(seen.body.data.exercise.judge.config, undefined, 'but never with what');
});

async function seedCohort({ dueAt = null } = {}) {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const alice = await makeUser({ name: 'دوین غریبی', email: 'dwin@example.com', studentId: '40012001' });
  const bob = await makeUser({ name: 'Bob', email: 'bob@example.com', studentId: '40012002' });

  const first = await makeExercise({ author: instructor.model, title: 'Alpha', order: 0, dueAt });
  const second = await makeExercise({ author: instructor.model, title: 'Beta', order: 1 });
  await makeTest(first, { kind: 'html.element-exists', config: { selector: '#app' } });
  await makeTest(second, { kind: 'html.element-exists', config: { selector: '#app' } });

  return { instructor, alice, bob, first, second };
}

async function submit(student, exercise, score, createdAt = new Date()) {
  const submission = await Submission.create({
    exercise: exercise._id,
    student: student._id,
    revision: 1,
    sources: { html: '<div id="app"></div>', css: '', javascript: '' },
    score,
    verifiedScore: score,
    coverage: 100,
    scorePolicy: 'verified-only',
    totals: { total: 1, passed: score >= 100 ? 1 : 0, failed: score >= 100 ? 0 : 1, pending: 0 },
    results: [],
    status: 'graded',
  });
  await Submission.collection.updateOne({ _id: submission._id }, { $set: { createdAt } });
  return submission;
}

test('the gradebook is a full student × exercise table', async () => {
  const { instructor, alice, bob, first, second } = await seedCohort();
  await submit(alice, first, 100);
  await submit(alice, second, 60);
  await submit(bob, first, 80);

  const response = await instructor.get('/api/reports/gradebook');
  assert.equal(response.status, 200);

  const table = response.body.data;
  assert.equal(table.exercises.length, 2);
  assert.equal(table.rows.length, 2);

  const aliceRow = table.rows.find((row) => row.student.email === 'dwin@example.com');
  assert.deepEqual(aliceRow.cells.map((cell) => cell.score), [100, 60]);
  assert.equal(aliceRow.average, 80);
  assert.equal(aliceRow.completed, 2);

  const bobRow = table.rows.find((row) => row.student.email === 'bob@example.com');
  assert.deepEqual(bobRow.cells.map((cell) => cell.score), [80, null], 'a missing submission is a blank');
  assert.equal(bobRow.average, 80, 'a blank must not be averaged as a zero');
  assert.equal(bobRow.completed, 1);
});

test('missing work counts as zero only when the caller asks for it', async () => {
  const { instructor, bob, first } = await seedCohort();
  await submit(bob, first, 80);

  const asZero = await instructor.get('/api/reports/gradebook?missing=zero');
  const bobRow = asZero.body.data.rows.find((row) => row.student.email === 'bob@example.com');

  assert.equal(bobRow.average, 40, '80 and a zero average to 40');
  assert.equal(bobRow.cells[1].score, null, 'the cell is still shown as blank');
  assert.equal(asZero.body.data.policy.treatMissingAsZero, true);
});

test('the late penalty is applied at read time from the current deadline', async () => {
  const dueAt = new Date('2026-01-10T00:00:00Z');
  const { instructor, alice, first } = await seedCohort({ dueAt });
  await submit(alice, first, 100, new Date('2026-01-12T09:00:00Z'));

  const rowFor = (response) => response.body.data.rows
    .find((row) => row.student.email === 'dwin@example.com');

  const before = await instructor.get('/api/reports/gradebook');
  assert.equal(rowFor(before).cells[0].score, 100, 'no penalty configured yet');

  const admin = await actor(app, ROLES.ADMIN);
  await admin.patch('/api/admin/settings').send({ grading: { latePenaltyPercentPerDay: 10 } });

  const after = await instructor.get('/api/reports/gradebook');
  const cell = rowFor(after).cells[0];
  assert.equal(cell.daysLate, 3);
  assert.equal(cell.score, 70, 'three days at 10% a day');
  assert.equal(cell.rawScore, 100, 'the stored score is untouched');
  assert.equal(cell.penalty, 30);
});

test('the gradebook can be scoped to a group', async () => {
  const { instructor, alice, bob, first } = await seedCohort();
  await submit(alice, first, 90);
  await submit(bob, first, 40);

  const group = await Group.create({
    name: 'Section 2',
    slug: 'section-2',
    owner: instructor.model._id,
    members: [alice._id],
  });

  const response = await instructor.get(`/api/reports/gradebook?group=${group._id}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.group.name, 'Section 2');
  assert.equal(response.body.data.rows.length, 1);
  assert.equal(response.body.data.rows[0].student.email, 'dwin@example.com');
});

test('per-exercise columns summarise the cohort', async () => {
  const { instructor, alice, bob, first } = await seedCohort();
  await submit(alice, first, 100);
  await submit(bob, first, 50);

  const response = await instructor.get('/api/reports/gradebook');
  const column = response.body.data.columns[0];

  assert.equal(column.submitted, 2);
  assert.equal(column.average, 75);
  assert.equal(column.solved, 1);
});

test('the CSV export matches the table and neutralises formula injection', async () => {
  const { instructor, first } = await seedCohort();
  const attacker = await makeUser({ name: '=cmd|\' /c calc\'!A1', email: 'evil@example.com' });
  await submit(attacker, first, 55);

  const response = await instructor.get('/api/reports/gradebook.csv');

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /text\/csv/);
  assert.match(response.headers['content-disposition'], /attachment; filename="gradebook-/);

  const body = response.text;
  assert.match(body, /name,email,studentId,Alpha,Beta,average/);
  assert.match(body, /55/);
  assert.ok(!/^"?=cmd/m.test(body), 'a leading = would execute when opened in a spreadsheet');
  assert.match(body, /'=cmd/, 'it should be prefixed, not dropped');
});

test('a student cannot read the gradebook, and export is a separate permission', async () => {
  const student = await actor(app, ROLES.STUDENT);
  assert.equal((await student.get('/api/reports/gradebook')).status, 403);
  assert.equal((await student.get('/api/reports/gradebook.csv')).status, 403);

  const ta = await actor(app, ROLES.TA);
  assert.equal((await ta.get('/api/reports/gradebook')).status, 200);
  assert.equal((await ta.get('/api/reports/gradebook.csv')).status, 403);
});

test('an empty instance returns an empty table rather than failing', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);

  const response = await instructor.get('/api/reports/gradebook');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data.rows, []);
  assert.equal(response.body.data.summary.classAverage, null);
});
