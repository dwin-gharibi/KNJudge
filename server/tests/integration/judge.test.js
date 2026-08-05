'use strict';

process.env.JUDGE_WORKER_TOKEN = 'test-worker-token-long-enough-to-be-real';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { actor, makeExercise, makeTest } = require('../helpers/factory');
const JudgeJob = require('../../src/models/JudgeJob');
const Worker = require('../../src/models/Worker');
const Submission = require('../../src/models/Submission');
const Role = require('../../src/models/Role');
const rbac = require('../../src/services/rbac.service');
const queue = require('../../src/services/judge/queue.service');
const registry = require('../../src/services/judge/registry');
const { ROLES } = require('../../src/config/constants');

const WORKER_TOKEN = 'test-worker-token-long-enough-to-be-real';
const WORKER_ID = 'worker-test-01';

let app;

test.before(async () => {
  await db.start();
  app = createApp();
});
test.after(async () => db.stop());
test.beforeEach(async () => {
  await db.clear();
  await Role.ensureDefaults();
  rbac.invalidate();
});

function fleet(workerId = WORKER_ID) {
  const agent = request.agent(app);
  const wrap = (method) => (url) => agent[method](url)
    .set('authorization', `Bearer ${WORKER_TOKEN}`)
    .set('x-worker-id', workerId);
  return { get: wrap('get'), post: wrap('post') };
}

async function seedJob({ judge = 'command' } = {}) {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model, published: true });
  exercise.judge = { type: judge, config: { command: 'npm test', reportFormat: 'junit', timeoutMs: 30_000 } };
  await exercise.save();

  const tests = [
    await makeTest(exercise, { title: 'adds an item', kind: `${judge}.case`, weight: 2, order: 0 }),
    await makeTest(exercise, { title: 'removes an item', kind: `${judge}.case`, weight: 3, order: 1 }),
  ];

  const student = await actor(app, ROLES.STUDENT);
  const submission = await Submission.create({
    exercise: exercise._id,
    student: student.model._id,
    revision: 1,
    sources: { html: '<div></div>', css: '', javascript: '' },
  });

  const job = await queue.enqueueForSubmission(submission, exercise, tests);
  return { instructor, student, exercise, tests, submission, job };
}

test('every judge declares where it runs and whether it executes code', () => {
  for (const judge of registry.catalogue()) {
    assert.ok(['api', 'browser', 'worker'].includes(judge.where), `${judge.key} has no location`);
    if (judge.where === 'api') {
      assert.equal(judge.executesStudentCode, false, `${judge.key} claims to execute code on the API`);
    }
  }

  assert.equal(registry.getJudge('static').executesStudentCode, false);
  assert.deepEqual(
    registry.workerJudges().sort(),
    ['command', 'cypress', 'express', 'jest', 'react'],
  );
  assert.equal(registry.needsWorker('static'), false);
  assert.equal(registry.needsWorker('jest'), true);
});

test('judge configuration is validated against the judge schema', () => {
  const missing = registry.validateJudgeConfig('jest', {});
  assert.ok(missing.errors.some((error) => error.field === 'bundleAsset'));

  const bad = registry.validateJudgeConfig('command', {
    command: 'npm test', reportFormat: 'nonsense',
  });
  assert.ok(bad.errors.some((error) => error.field === 'reportFormat'));

  const good = registry.validateJudgeConfig('command', {
    command: 'npm test', reportFormat: 'tap', timeoutMs: 45_000,
  });
  assert.deepEqual(good.errors, []);
  assert.equal(good.config.timeoutMs, 45_000);
  assert.equal(good.config.reportPath, 'report.xml', 'a default was not applied');
});

test('a worker-judged submission produces a job; a static one does not', async () => {
  const { job, submission } = await seedJob();

  assert.ok(job, 'no job was queued for a command-judged exercise');
  assert.equal(job.status, 'queued');
  assert.equal(job.payload.tests.length, 2);

  const stored = await Submission.findById(submission._id);
  assert.equal(stored.judgeStatus, 'queued');

  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const staticExercise = await makeExercise({ author: instructor.model });
  const staticSubmission = await Submission.create({
    exercise: staticExercise._id, student: instructor.model._id, revision: 1,
    sources: { html: '', css: '', javascript: '' },
  });
  assert.equal(await queue.enqueueForSubmission(staticSubmission, staticExercise, []), null);
});

test('the job carries the test weights from the database', async () => {
  const { job } = await seedJob();
  assert.deepEqual(job.payload.tests.map((test) => test.weight).sort(), [2, 3]);
});

test('a worker registers, claims a job and reports a result', async () => {
  const { submission } = await seedJob();
  const worker = fleet();

  const registered = await worker.post('/api/judge/workers/register')
    .send({ judges: ['command'], hostname: 'runner-1', concurrency: 2 });
  assert.equal(registered.status, 200);
  assert.equal(registered.body.data.worker.workerId, WORKER_ID);

  const claimed = await worker.post('/api/judge/workers/claim').send({ judges: ['command'] });
  assert.equal(claimed.status, 200);
  const job = claimed.body.data.job;
  assert.ok(job, 'nothing was handed out');
  assert.equal(job.judge, 'command');
  assert.equal(job.tests.length, 2);

  assert.equal(job.tests[0].weight, undefined, 'the worker was told a weight');

  const reported = await worker.post(`/api/judge/workers/jobs/${job.id}/result`).send({
    fence: job.fence,
    results: [
      { test: job.tests[0].id, passed: true, durationMs: 12 },
      { test: job.tests[1].id, passed: false, actual: 'expected 0 to equal 1', durationMs: 4 },
    ],
    stdout: 'ran 2 tests',
    exitCode: 1,
    durationMs: 900,
  });
  assert.equal(reported.status, 200);

  const graded = await Submission.findById(submission._id);
  assert.equal(graded.judgeStatus, 'done');
  assert.equal(graded.results.length, 2);

  assert.equal(graded.score, 40);
});

test('two workers racing for one job produce exactly one winner', async () => {
  await seedJob();
  const a = fleet('worker-a');
  const b = fleet('worker-b');

  await a.post('/api/judge/workers/register').send({ judges: ['command'] });
  await b.post('/api/judge/workers/register').send({ judges: ['command'] });

  const [first, second] = await Promise.all([
    a.post('/api/judge/workers/claim').send({ judges: ['command'] }),
    b.post('/api/judge/workers/claim').send({ judges: ['command'] }),
  ]);

  const claimed = [first.body.data.job, second.body.data.job].filter(Boolean);
  assert.equal(claimed.length, 1, 'the same job was handed to both workers');
});

test('a worker only receives judges it declared', async () => {
  await seedJob({ judge: 'command' });
  const worker = fleet();
  await worker.post('/api/judge/workers/register').send({ judges: ['jest'] });

  const claimed = await worker.post('/api/judge/workers/claim').send({ judges: ['jest'] });
  assert.equal(claimed.body.data.job, null, 'a jest-only worker was given a command job');
});

test('a bad or missing worker token is refused', async () => {
  await seedJob();

  const noToken = await request(app).post('/api/judge/workers/claim').set('x-worker-id', WORKER_ID);
  assert.equal(noToken.status, 401);

  const wrongToken = await request(app).post('/api/judge/workers/claim')
    .set('authorization', 'Bearer not-the-token')
    .set('x-worker-id', WORKER_ID);
  assert.equal(wrongToken.status, 401);
});

test('a worker cannot report on a job it does not hold', async () => {
  await seedJob();
  const owner = fleet('worker-owner');
  const thief = fleet('worker-thief');

  await owner.post('/api/judge/workers/register').send({ judges: ['command'] });
  await thief.post('/api/judge/workers/register').send({ judges: ['command'] });

  const claimed = await owner.post('/api/judge/workers/claim').send({ judges: ['command'] });
  const job = claimed.body.data.job;

  const stolen = await thief.post(`/api/judge/workers/jobs/${job.id}/result`)
    .send({ fence: job.fence, results: [{ test: job.tests[0].id, passed: true }] });

  assert.equal(stolen.status, 403);
  assert.equal(stolen.body.error.code, 'JOB_NOT_YOURS');
});

test('a resurrected worker cannot overwrite a newer run', async () => {
  const { job } = await seedJob();
  const worker = fleet();
  await worker.post('/api/judge/workers/register').send({ judges: ['command'] });

  const first = (await worker.post('/api/judge/workers/claim').send({ judges: ['command'] })).body.data.job;
  const staleFence = first.fence;

  await JudgeJob.updateOne({ _id: job._id }, {
    $set: { status: 'queued', claimedBy: null, heartbeatAt: null },
  });
  const second = (await worker.post('/api/judge/workers/claim').send({ judges: ['command'] })).body.data.job;
  assert.notEqual(second.fence, staleFence, 'the fence did not move on re-claim');

  const stale = await worker.post(`/api/judge/workers/jobs/${job._id}/result`).send({
    fence: staleFence,
    results: [{ test: first.tests[0].id, passed: true }],
  });

  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'JOB_FENCED');
});

test('a result for a test the job was not given is discarded', async () => {
  const { submission } = await seedJob();
  const worker = fleet();
  await worker.post('/api/judge/workers/register').send({ judges: ['command'] });
  const job = (await worker.post('/api/judge/workers/claim').send({ judges: ['command'] })).body.data.job;

  await worker.post(`/api/judge/workers/jobs/${job.id}/result`).send({
    fence: job.fence,
    results: [
      { test: job.tests[0].id, passed: true },
      { test: '507f1f77bcf86cd799439011', passed: true, weight: 1000 },
    ],
  });

  const graded = await Submission.findById(submission._id);
  assert.equal(graded.results.length, 2, 'a foreign test result was accepted');
  assert.ok(
    graded.results.every((result) => job.tests.some((t) => String(result.test) === t.id)),
    'a result was stored for a test outside the job',
  );
});

test('a test the worker never mentions does not silently pass', async () => {
  const { submission } = await seedJob();
  const worker = fleet();
  await worker.post('/api/judge/workers/register').send({ judges: ['command'] });
  const job = (await worker.post('/api/judge/workers/claim').send({ judges: ['command'] })).body.data.job;

  await worker.post(`/api/judge/workers/jobs/${job.id}/result`).send({
    fence: job.fence,
    results: [{ test: job.tests[0].id, passed: true }],
  });

  const graded = await Submission.findById(submission._id);
  const unreported = graded.results.find((result) => String(result.test) === job.tests[1].id);
  assert.ok(unreported, 'the unmentioned test vanished from the report');
  assert.equal(unreported.passed, false);
  assert.equal(unreported.skipped, true);
  assert.match(unreported.actual, /did not report/);
});

test('a heartbeat marks the job running and keeps it alive', async () => {
  const { job } = await seedJob();
  const worker = fleet();
  await worker.post('/api/judge/workers/register').send({ judges: ['command'] });
  const claimed = (await worker.post('/api/judge/workers/claim').send({ judges: ['command'] })).body.data.job;

  const beat = await worker.post(`/api/judge/workers/jobs/${claimed.id}/heartbeat`).send({ fence: claimed.fence });
  assert.equal(beat.status, 200);

  const stored = await JudgeJob.findById(job._id);
  assert.equal(stored.status, 'running');
  assert.ok(stored.heartbeatAt);
  assert.ok(stored.startedAt);
});

test('a job whose worker died is requeued', async () => {
  const { job } = await seedJob();
  const worker = fleet();
  await worker.post('/api/judge/workers/register').send({ judges: ['command'] });
  await worker.post('/api/judge/workers/claim').send({ judges: ['command'] });

  await JudgeJob.updateOne({ _id: job._id }, {
    $set: { status: 'running', heartbeatAt: new Date(Date.now() - 10 * 60_000) },
  });

  const outcome = await JudgeJob.reapStale({ heartbeatTimeoutMs: 60_000 });
  assert.equal(outcome.requeued, 1);
  assert.equal((await JudgeJob.findById(job._id)).status, 'queued');
});

test('a job that has exhausted its attempts fails instead of looping', async () => {
  const { job } = await seedJob();

  await JudgeJob.updateOne({ _id: job._id }, {
    $set: {
      status: 'running',
      heartbeatAt: new Date(Date.now() - 10 * 60_000),
      attempts: 3,
      maxAttempts: 3,
    },
  });

  const outcome = await JudgeJob.reapStale({ heartbeatTimeoutMs: 60_000 });
  assert.equal(outcome.failed, 1);

  const stored = await JudgeJob.findById(job._id);
  assert.equal(stored.status, 'failed');
  assert.match(stored.error, /stopped responding/);
});

test('a healthy job is left alone by the reaper', async () => {
  const { job } = await seedJob();
  await JudgeJob.updateOne({ _id: job._id }, {
    $set: { status: 'running', heartbeatAt: new Date() },
  });

  const outcome = await JudgeJob.reapStale({ heartbeatTimeoutMs: 60_000 });
  assert.equal(outcome.requeued, 0);
  assert.equal((await JudgeJob.findById(job._id)).status, 'running');
});

test('the status endpoint reports capacity and uncovered judges', async () => {
  await seedJob();
  const worker = fleet();
  await worker.post('/api/judge/workers/register').send({ judges: ['command'], concurrency: 4 });

  const ta = await actor(app, ROLES.TA);
  const response = await ta.get('/api/judge/status');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.online, 1);
  assert.equal(response.body.data.capacity, 4);
  assert.equal(response.body.data.queue.byStatus.queued, 1);

  assert.ok(response.body.data.uncoveredJudges.includes('cypress'));
  assert.ok(!response.body.data.uncoveredJudges.includes('command'));
});

test('a student cannot see the fleet', async () => {
  const student = await actor(app, ROLES.STUDENT);
  assert.equal((await student.get('/api/judge/status')).status, 403);
});

test('an offline worker stops counting toward capacity', async () => {
  const worker = fleet();
  await worker.post('/api/judge/workers/register').send({ judges: ['command'], concurrency: 4 });
  await Worker.updateOne({ workerId: WORKER_ID }, {
    $set: { lastSeenAt: new Date(Date.now() - 60 * 60_000) },
  });

  const ta = await actor(app, ROLES.TA);
  const response = await ta.get('/api/judge/status');
  assert.equal(response.body.data.online, 0);
  assert.equal(response.body.data.capacity, 0);
  assert.ok(response.body.data.uncoveredJudges.includes('command'));
});

test('a sample worker test is reported but kept out of the score', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model, published: true });
  exercise.judge = { type: 'command', config: { command: 'npm test', reportFormat: 'junit', timeoutMs: 30_000 } };
  await exercise.save();

  const scored = await makeTest(exercise, { title: 'real check', kind: 'command.case', weight: 4, order: 0 });
  const sample = await makeTest(exercise, {
    title: 'worked example', kind: 'command.case', weight: 6, sample: true, order: 1,
  });

  const student = await actor(app, ROLES.STUDENT);
  const submission = await Submission.create({
    exercise: exercise._id,
    student: student.model._id,
    revision: 1,
    sources: { html: '<div></div>', css: '', javascript: '' },
  });
  const job = await queue.enqueueForSubmission(submission, exercise, [scored, sample]);

  await queue.applyResult(job, {
    failed: false,
    results: [
      { test: String(scored._id), passed: true },
      { test: String(sample._id), passed: false },
    ],
  });

  const stored = await Submission.findById(submission._id);
  assert.equal(stored.score, 100, 'a failing sample must not lower the worker-judged mark');
  assert.equal(stored.totals.samples, 1, 'the sample is still counted as run');

  const sampleRow = stored.results.find((result) => String(result.test) === String(sample._id));
  assert.ok(sampleRow, 'the sample is still in the report');
  assert.equal(sampleRow.sample, true, 'and the flag survives the save');
  assert.equal(sampleRow.passed, false);
});

test('the framework judges validate their own configuration', () => {
  const react = registry.validateJudgeConfig('react', { bundleAsset: 'abc', reportFormat: 'junit' });
  assert.deepEqual(react.errors, []);
  assert.equal(react.config.bundleAsset, 'abc');
  assert.equal(registry.validateJudgeConfig('react', {
    bundleAsset: 'abc', reportFormat: 'junit', buildRequired: 'false',
  }).config.buildRequired, false);
  assert.equal(registry.validateJudgeConfig('react', {
    bundleAsset: 'abc', reportFormat: 'junit', buildRequired: true,
  }).config.buildRequired, true);

  const express = registry.validateJudgeConfig('express', { reportFormat: 'junit' });
  assert.ok(express.errors.some((error) => error.field === 'bundleAsset'));

  assert.equal(registry.needsWorker('react'), true);
  assert.equal(registry.needsWorker('express'), true);
  assert.equal(registry.getJudge('react').verified, true);
});
