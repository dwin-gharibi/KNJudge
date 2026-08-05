'use strict';

process.env.JUDGE_WORKER_TOKEN = process.env.JUDGE_WORKER_TOKEN || 'test-worker-token-0123456789abcdef';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { actor, makeExercise, makeTest } = require('../helpers/factory');
const { createZip } = require('../../src/lib/archive/zip');
const JudgeJob = require('../../src/models/JudgeJob');
const Submission = require('../../src/models/Submission');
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

const PAGE = '<!DOCTYPE html><html lang="fa"><head><meta charset="UTF-8"><title>t</title></head>'
  + '<body><div id="app" class="card"></div></body></html>';

async function uploadProject(agent, files, filename = 'project.zip') {
  const response = await agent
    .post('/api/assets')
    .field('purpose', 'submission-archive')
    .attach('file', createZip(files), { filename, contentType: 'application/zip' });

  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data;
}

async function uploadExercise({ submissionMode = 'upload' } = {}) {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  exercise.submissionMode = submissionMode;
  await exercise.save();

  await makeTest(exercise, {
    title: 'App container exists',
    kind: 'html.element-exists',
    config: { selector: '#app.card', min: 1 },
    weight: 2,
  });
  await makeTest(exercise, {
    title: 'Card is flex',
    kind: 'css.declaration',
    config: { selector: '.card', property: 'display', mode: 'equals', value: 'flex' },
    weight: 3,
  });

  return { instructor, exercise };
}

test('a project archive is graded from its index.html and stylesheet', async () => {
  const { exercise } = await uploadExercise();
  const student = await actor(app, ROLES.STUDENT);

  const asset = await uploadProject(student, {
    'index.html': PAGE,
    'style.css': '.card { display: flex; gap: 8px; }',
    'app.js': "console.log('hello');",
    'README.md': '# project',
  });

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ archive: asset.id });

  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.equal(response.body.data.submission.score, 100, 'both assertions should pass');

  const stored = await Submission.findById(response.body.data.submission.id);
  assert.equal(String(stored.archive), asset.id, 'the archive is kept, not just its projection');
  assert.match(stored.sources.html, /id="app"/);
  assert.match(stored.sources.css, /display: flex/);
});

test('a top-level index.html wins over a deeper one', async () => {
  const { exercise } = await uploadExercise();
  const student = await actor(app, ROLES.STUDENT);

  const asset = await uploadProject(student, {
    'docs/examples/index.html': '<html><body><p>not the answer</p></body></html>',
    'index.html': PAGE,
    'src/styles/style.css': '.card { display: flex; }',
  });

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ archive: asset.id });

  assert.equal(response.status, 201);
  const stored = await Submission.findById(response.body.data.submission.id);
  assert.match(stored.sources.html, /id="app"/, 'the root index.html should have been chosen');
  assert.doesNotMatch(stored.sources.html, /not the answer/);
});

test('an archive with a differently named page still grades', async () => {
  const { exercise } = await uploadExercise();
  const student = await actor(app, ROLES.STUDENT);

  const asset = await uploadProject(student, {
    'home.html': PAGE,
    'theme.css': '.card { display: flex; }',
  });

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ archive: asset.id });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.submission.score, 100);
});

test('an archive with nothing gradeable is refused, and says what was in it', async () => {
  const { exercise } = await uploadExercise();
  const student = await actor(app, ROLES.STUDENT);

  const asset = await uploadProject(student, { 'notes.txt': 'hello', 'data.json': '{}' });

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ archive: asset.id });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'EMPTY_ARCHIVE');
  assert.ok(response.body.error.details.entries.includes('notes.txt'));
});

test('a student cannot submit another student’s upload', async () => {
  const { exercise } = await uploadExercise();
  const owner = await actor(app, ROLES.STUDENT);
  const thief = await actor(app, ROLES.STUDENT);

  const asset = await uploadProject(owner, { 'index.html': PAGE, 'style.css': '.card{display:flex}' });

  const response = await thief.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ archive: asset.id });

  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'NOT_ASSET_OWNER');
});

test('an upload of the wrong purpose cannot be submitted as a project', async () => {
  const { instructor, exercise } = await uploadExercise();

  const starter = await instructor.post('/api/assets')
    .field('purpose', 'exercise-starter')
    .attach('file', createZip({ 'index.html': PAGE }), { filename: 'init.zip', contentType: 'application/zip' });
  assert.equal(starter.status, 201);

  const response = await instructor.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ archive: starter.body.data.id });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'ASSET_WRONG_PURPOSE');
});

test('an editor-only exercise refuses an uploaded project', async () => {
  const { exercise } = await uploadExercise({ submissionMode: 'editor' });
  const student = await actor(app, ROLES.STUDENT);
  const asset = await uploadProject(student, { 'index.html': PAGE });

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ archive: asset.id });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'UPLOAD_NOT_ALLOWED');
});

test('an upload-only exercise refuses pasted sources', async () => {
  const { exercise } = await uploadExercise({ submissionMode: 'upload' });
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: PAGE, css: '.card { display: flex; }' });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'UPLOAD_REQUIRED');
});

test('a "both" exercise accepts either', async () => {
  const { exercise } = await uploadExercise({ submissionMode: 'both' });
  const student = await actor(app, ROLES.STUDENT);

  const typed = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: PAGE, css: '.card { display: flex; }' });
  assert.equal(typed.status, 201);

  const asset = await uploadProject(student, { 'index.html': PAGE, 'style.css': '.card{display:flex}' });
  const uploaded = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ archive: asset.id });
  assert.equal(uploaded.status, 201);
  assert.equal(uploaded.body.data.submission.revision, 2);
});

test('submitting to a worker-judged exercise queues a job', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  exercise.submissionMode = 'both';
  exercise.judge = { type: 'command', config: { command: 'npm test', reportFormat: 'junit' } };
  await exercise.save();

  await makeTest(exercise, { title: 'suite', kind: 'command.case', config: {}, weight: 5 });

  const student = await actor(app, ROLES.STUDENT);
  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: PAGE });

  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.ok(response.body.data.judgeJob, 'the response should name the queued job');
  assert.equal(response.body.data.judgeJob.judge, 'command');

  const job = await JudgeJob.findById(response.body.data.judgeJob.id);
  assert.ok(job);
  assert.equal(job.status, 'queued');
  assert.equal(String(job.submission), response.body.data.submission.id);

  const stored = await Submission.findById(response.body.data.submission.id);
  assert.equal(stored.judgeStatus, 'queued');
});

test('a statically judged exercise queues nothing', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  await makeTest(exercise, { kind: 'html.element-exists', config: { selector: '#app' } });

  const student = await actor(app, ROLES.STUDENT);
  const response = await student.post(`/api/exercises/${exercise._id}/submissions`).send({ html: PAGE });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.judgeJob, null);
  assert.equal(await JudgeJob.countDocuments(), 0);
});

test('a queued archive submission hands the worker the whole project', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  exercise.submissionMode = 'upload';
  exercise.judge = { type: 'command', config: { command: 'npm test', reportFormat: 'junit' } };
  await exercise.save();
  await makeTest(exercise, { title: 'suite', kind: 'command.case', config: {}, weight: 5 });

  const student = await actor(app, ROLES.STUDENT);
  const asset = await uploadProject(student, {
    'index.html': PAGE,
    'package.json': '{"name":"p"}',
    'test/suite.test.js': 'test("x", () => {});',
  });

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ archive: asset.id });
  assert.equal(response.status, 201, JSON.stringify(response.body));

  const job = await JudgeJob.findById(response.body.data.judgeJob.id);
  assert.equal(String(job.payload.submissionAsset), asset.id,
    'the worker needs the archive, not the three-string projection');
});
