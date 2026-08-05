'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { actor, makeExercise, makeTest } = require('../helpers/factory');
const Submission = require('../../src/models/Submission');
const Result = require('../../src/models/Result');
const { ROLES } = require('../../src/config/constants');

let app;

test.before(async () => {
  await db.start();
  app = createApp();
});
test.after(async () => db.stop());
test.beforeEach(async () => db.clear());

const GOOD = {
  html: '<!DOCTYPE html><html lang="en"><head><title>t</title></head><body><div id="app" class="card"><button id="go">Go</button><p id="out"></p></div></body></html>',
  css: '.card { display: flex; gap: 8px; }',
  javascript: "document.querySelector('#go').addEventListener('click', () => { document.querySelector('#out').textContent = 'done'; });",
};

async function seedExercise(overrides = {}) {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model, ...overrides });
  const tests = [
    await makeTest(exercise, {
      title: 'App exists', kind: 'html.element-exists', config: { selector: '#app' }, weight: 2, order: 0,
    }),
    await makeTest(exercise, {
      title: 'Card is flex',
      kind: 'css.declaration',
      config: { selector: '.card', property: 'display', mode: 'equals', value: 'flex' },
      weight: 3,
      order: 1,
    }),
    await makeTest(exercise, {
      title: 'Click listener', kind: 'js.event-listener', config: { events: ['click'], mode: 'all' }, weight: 2, order: 2,
    }),
  ];
  return { instructor, exercise, tests };
}

test('a correct submission is graded 100 and persisted', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  assert.equal(response.status, 201);
  assert.equal(response.body.data.submission.score, 100);
  assert.equal(response.body.data.submission.verifiedScore, 100);
  assert.equal(response.body.data.submission.revision, 1);
  assert.equal(response.body.data.submission.totals.passed, 3);
  assert.equal(response.body.data.submission.status, 'graded');

  const stored = await Submission.findOne({ exercise: exercise._id });
  assert.equal(stored.score, 100);
  assert.equal(stored.results.length, 3, 'per-assertion results must be persisted');
  assert.equal(await Result.countDocuments({ submission: stored._id }), 3, 'flat results feed the reports');
});

test('a partially correct submission gets a weighted score with explanations', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: '<div id="app"></div>', css: '', javascript: '' });

  assert.equal(response.body.data.submission.score, 28.57);
  const failing = response.body.data.submission.results.filter((result) => !result.passed);
  assert.equal(failing.length, 2);
  for (const result of failing) {
    assert.ok(result.expected.length > 0);
    assert.ok(result.actual.length > 0);
  }
});

test('the client cannot dictate its own score', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`).send({
    html: '<div></div>',
    css: '',
    javascript: '',
    score: 100,
    verifiedScore: 100,
    results: [{ passed: true }],
    status: 'graded',
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.submission.score, 0);
  const stored = await Submission.findById(response.body.data.submission.id);
  assert.equal(stored.score, 0);
});

test('submissions are versioned per student', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);

  const first = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: '<div></div>', css: '', javascript: '' });
  const second = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  assert.equal(first.body.data.submission.revision, 1);
  assert.equal(second.body.data.submission.revision, 2);
  assert.equal(await Submission.countDocuments({ exercise: exercise._id }), 2, 'history is preserved');
});

test('an empty submission is rejected', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: '   ', css: '', javascript: '' });
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'EMPTY_SUBMISSION');
});

test('oversized source is rejected before grading', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  const response = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: 'x'.repeat(70_000), css: '', javascript: '' });
  assert.equal(response.status, 422);
});

test('the submission limit is enforced', async () => {
  const { exercise } = await seedExercise({ maxSubmissions: 2 });
  const student = await actor(app, ROLES.STUDENT);

  await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);
  await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);
  const third = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  assert.equal(third.status, 409);
  assert.equal(third.body.error.code, 'SUBMISSION_LIMIT_REACHED');
});

test('a late submission is flagged, and blocked when late submissions are off', async () => {
  const yesterday = new Date(Date.now() - 86_400_000);

  const late = await seedExercise({ dueAt: yesterday, allowLateSubmissions: true });
  const student = await actor(app, ROLES.STUDENT);
  const flagged = await student.post(`/api/exercises/${late.exercise._id}/submissions`).send(GOOD);
  assert.equal(flagged.status, 201);
  assert.equal(flagged.body.data.submission.late, true);

  const closed = await seedExercise({ dueAt: yesterday, allowLateSubmissions: false });
  const blocked = await student.post(`/api/exercises/${closed.exercise._id}/submissions`).send(GOOD);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'DEADLINE_PASSED');
});

test('submitting to an unpublished exercise is impossible for a student', async () => {
  const { exercise } = await seedExercise({ published: false });
  const student = await actor(app, ROLES.STUDENT);
  const response = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);
  assert.equal(response.status, 404);
});

test('dry-run grades without persisting and redacts hidden tests', async () => {
  const { exercise } = await seedExercise();
  await makeTest(exercise, {
    title: 'Secret', kind: 'html.element-exists', config: { selector: '#out' }, hidden: true, weight: 3, order: 3,
  });
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/dry-run`).send(GOOD);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.persisted, false);
  assert.equal(response.body.data.score, 100);
  assert.equal(await Submission.countDocuments(), 0, 'a dry run must not create a submission');

  const hidden = response.body.data.results.find((result) => result.hidden);
  assert.equal(hidden.title, 'Hidden test');
  assert.equal(hidden.kind, null);
  assert.equal(hidden.expected, '');
  assert.equal(hidden.passed, true, 'the outcome is still reported, just not the details');
});

async function seedRuntimeExercise() {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  const staticTest = await makeTest(exercise, {
    title: 'App exists', kind: 'html.element-exists', config: { selector: '#app' }, weight: 5, order: 0,
  });
  const runtimeTest = await makeTest(exercise, {
    title: 'Click sets text',
    kind: 'runtime.behavior',
    config: {
      steps: [{ action: 'click', selector: '#go' }],
      assertSelector: '#out',
      assertType: 'text',
      assertMode: 'equals',
      assertValue: 'done',
    },
    weight: 5,
    order: 1,
  });
  return { instructor, exercise, staticTest, runtimeTest };
}

test('a dry run ships the weights behind its score, and the policy they were applied under', async () => {
  const { exercise } = await seedRuntimeExercise();
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/dry-run`).send(GOOD);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.scorePolicy, exercise.scorePolicy);
  assert.equal(response.body.data.totals.pending, 1, 'the behaviour test cannot be decided here');

  const { weights, earned } = response.body.data;
  assert.equal(weights.verified, 5);
  assert.equal(weights.runtime, 5, 'the pending test still carries its weight');
  assert.equal(weights.total, 10);
  assert.equal(earned.verified, 5);
  assert.equal(earned.runtime, 0, 'nothing is earned for a test that has not run');
  assert.equal(weights.scored, weights.verified);
  assert.equal(response.body.data.score, 100);
});

test('a sample test is run and reported but carries no weight in the score', async () => {
  const { exercise } = await seedExercise();
  await makeTest(exercise, {
    title: 'Example', kind: 'html.element-exists', config: { selector: '#nope' },
    sample: true, weight: 50, order: 9,
  });
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/dry-run`).send(GOOD);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.score, 100, 'a failing sample must not lower the mark');
  assert.equal(response.body.data.totals.failed, 1, 'it is still reported as failed');
  assert.equal(response.body.data.totals.samples, 1);

  const sample = response.body.data.results.find((result) => result.sample);
  assert.ok(sample, 'the sample is in the report');
  assert.equal(sample.passed, false);
});

test('a sample can never be hidden, whichever way round it is set', async () => {
  const { exercise } = await seedExercise();
  const instructor = await actor(app, ROLES.INSTRUCTOR);

  const response = await instructor.post(`/api/exercises/${exercise._id}/tests`).send({
    title: 'Shown example',
    kind: 'html.element-exists',
    config: { selector: '#app' },
    sample: true,
    hidden: true,
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.test.sample, true);
  assert.equal(response.body.data.test.hidden, false, 'a hidden worked example teaches nothing');
});

test('?samples=true runs only the samples, and says so when there are none', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);

  const empty = await student.post(`/api/exercises/${exercise._id}/dry-run?samples=true`).send(GOOD);
  assert.equal(empty.status, 422);
  assert.equal(empty.body.error.code, 'NO_SAMPLE_TESTS');

  await makeTest(exercise, {
    title: 'Example', kind: 'html.element-exists', config: { selector: '#app' },
    sample: true, order: 9,
  });

  const response = await student.post(`/api/exercises/${exercise._id}/dry-run?samples=true`).send(GOOD);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.results.length, 1, 'only the sample is run');
  assert.equal(response.body.data.results[0].sample, true);
});

test('a submission with runtime tests is pending and ships a runtime plan', async () => {
  const { exercise, runtimeTest } = await seedRuntimeExercise();
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  assert.equal(response.body.data.submission.status, 'pending-runtime');
  assert.equal(response.body.data.submission.totals.pending, 1);
  assert.equal(response.body.data.runtimePlan.tests.length, 1);
  assert.equal(response.body.data.runtimePlan.tests[0].id, String(runtimeTest._id));
  assert.ok(response.body.data.runtimePlan.tests[0].config.steps);
});

test('the server derives the runtime verdict from a raw observation', async () => {
  const { exercise, runtimeTest } = await seedRuntimeExercise();
  const student = await actor(app, ROLES.STUDENT);

  const created = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);
  const submissionId = created.body.data.submission.id;

  const correct = await student.post(`/api/submissions/${submissionId}/run-tests`).send({
    observations: [{ test: String(runtimeTest._id), observed: { exists: true, value: 'done' } }],
  });
  assert.equal(correct.status, 200);
  const runtimeResult = correct.body.data.submission.results.find(
    (result) => result.test === String(runtimeTest._id),
  );
  assert.equal(runtimeResult.passed, true);
  assert.equal(runtimeResult.verified, false, 'sandbox results are never marked verified');
  assert.equal(correct.body.data.submission.status, 'graded');
});

test('a wrong observation fails the runtime assertion', async () => {
  const { exercise, runtimeTest } = await seedRuntimeExercise();
  const student = await actor(app, ROLES.STUDENT);
  const created = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const response = await student.post(`/api/submissions/${created.body.data.submission.id}/run-tests`).send({
    observations: [{ test: String(runtimeTest._id), observed: { exists: true, value: 'wrong' } }],
  });
  const runtimeResult = response.body.data.submission.results.find(
    (result) => result.test === String(runtimeTest._id),
  );
  assert.equal(runtimeResult.passed, false);
  assert.match(runtimeResult.actual, /wrong/);
});

test('a tampered client cannot claim a runtime pass without an observation', async () => {
  const { exercise, runtimeTest } = await seedRuntimeExercise();
  const student = await actor(app, ROLES.STUDENT);
  const created = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const response = await student.post(`/api/submissions/${created.body.data.submission.id}/run-tests`).send({
    observations: [{ test: String(runtimeTest._id), passed: true, verified: true, observed: { exists: true, value: 'WRONG' } }],
  });
  const runtimeResult = response.body.data.submission.results.find(
    (result) => result.test === String(runtimeTest._id),
  );
  assert.equal(runtimeResult.passed, false);
  assert.equal(runtimeResult.verified, false);
});

test('runtime results do not affect the score under the default policy', async () => {
  const { exercise, runtimeTest } = await seedRuntimeExercise();
  const student = await actor(app, ROLES.STUDENT);
  const created = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  assert.equal(created.body.data.submission.score, 100);

  const response = await student.post(`/api/submissions/${created.body.data.submission.id}/run-tests`).send({
    observations: [{ test: String(runtimeTest._id), observed: { exists: true, value: 'nope' } }],
  });
  assert.equal(response.body.data.submission.score, 100, 'an unverified failure must not lower the official score');
  assert.equal(response.body.data.submission.runtimeScore, 0);
});

test('under the combined policy runtime results do count', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model, scorePolicy: 'combined' });
  await makeTest(exercise, { title: 'App exists', kind: 'html.element-exists', config: { selector: '#app' }, weight: 5 });
  const runtimeTest = await makeTest(exercise, {
    title: 'Click sets text',
    kind: 'runtime.behavior',
    config: {
      steps: [{ action: 'click', selector: '#go' }],
      assertSelector: '#out', assertType: 'text', assertMode: 'equals', assertValue: 'done',
    },
    weight: 5,
    order: 1,
  });

  const student = await actor(app, ROLES.STUDENT);
  const created = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);
  assert.equal(created.body.data.submission.score, 50, 'the pending half is not yet earned');

  const response = await student.post(`/api/submissions/${created.body.data.submission.id}/run-tests`).send({
    observations: [{ test: String(runtimeTest._id), observed: { exists: true, value: 'done' } }],
  });
  assert.equal(response.body.data.submission.score, 100);
});

test('re-running tests recomputes the static half from stored source', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  const created = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: '<div id="app"></div>', css: '', javascript: '' });
  assert.ok(created.body.data.submission.score < 100);

  const rerun = await student.post(`/api/submissions/${created.body.data.submission.id}/run-tests`)
    .send({ html: GOOD.html, css: GOOD.css, javascript: GOOD.javascript });
  assert.equal(rerun.body.data.submission.score, created.body.data.submission.score);
});

test('a student sees only their own submissions', async () => {
  const { exercise } = await seedExercise();
  const alice = await actor(app, ROLES.STUDENT);
  const bob = await actor(app, ROLES.STUDENT);

  const aliceSubmission = await alice.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);
  await bob.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const mine = await alice.get('/api/submissions/me');
  assert.equal(mine.body.data.length, 1);

  const probe = await bob.get(`/api/submissions/${aliceSubmission.body.data.submission.id}`);
  assert.equal(probe.status, 404);
});

test('staff can list every submission for an exercise, students cannot', async () => {
  const { instructor, exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const staffView = await instructor.get(`/api/exercises/${exercise._id}/submissions`);
  assert.equal(staffView.status, 200);
  assert.equal(staffView.body.data.length, 1);
  assert.ok(staffView.body.data[0].student.name);

  const studentView = await student.get(`/api/exercises/${exercise._id}/submissions`);
  assert.equal(studentView.status, 403);
});

test('onlyLatest returns one submission per student', async () => {
  const { instructor, exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  await student.post(`/api/exercises/${exercise._id}/submissions`).send({ html: '<div></div>' });
  await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const all = await instructor.get(`/api/exercises/${exercise._id}/submissions`);
  assert.equal(all.body.data.length, 2);

  const latest = await instructor.get(`/api/exercises/${exercise._id}/submissions?onlyLatest=true`);
  assert.equal(latest.body.data.length, 1);
  assert.equal(latest.body.data[0].revision, 2);
});

test('hidden test details stay hidden in the student view of a submission', async () => {
  const { exercise } = await seedExercise();
  await makeTest(exercise, {
    title: 'Secret', kind: 'html.element-exists', config: { selector: '#nope' }, hidden: true, weight: 5, order: 9,
  });
  const student = await actor(app, ROLES.STUDENT);
  const created = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const hidden = created.body.data.submission.results.find((result) => result.hidden);
  assert.equal(hidden.title, 'Hidden test');
  assert.equal(hidden.expected, '');
  assert.equal(hidden.actual, '');
  assert.equal(hidden.passed, false);
});

test('staff can leave feedback and override the score without destroying it', async () => {
  const { instructor, exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  const created = await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: '<div id="app"></div>', css: '', javascript: '' });
  const automaticScore = created.body.data.submission.score;

  const reviewed = await instructor.patch(`/api/submissions/${created.body.data.submission.id}/feedback`)
    .send({ body: 'Good structure, but the CSS is missing.', scoreOverride: 75 });

  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.data.submission.score, automaticScore, 'the automatic score is preserved');
  assert.equal(reviewed.body.data.submission.effectiveScore, 75);
  assert.equal(reviewed.body.data.submission.feedback.scoreOverride, 75);

  const studentView = await student.get(`/api/submissions/${created.body.data.submission.id}`);
  assert.equal(studentView.body.data.submission.feedback.body, 'Good structure, but the CSS is missing.');
});

test('a student cannot leave feedback on their own submission', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  const created = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const response = await student.patch(`/api/submissions/${created.body.data.submission.id}/feedback`)
    .send({ body: 'Perfect!', scoreOverride: 100 });
  assert.equal(response.status, 403);
});

test('a score override outside 0–100 is rejected', async () => {
  const { instructor, exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  const created = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const response = await instructor.patch(`/api/submissions/${created.body.data.submission.id}/feedback`)
    .send({ scoreOverride: 150 });
  assert.equal(response.status, 422);
});

test('parse diagnostics reach the student as actionable feedback', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/submissions`).send({
    html: '<div id="app"><span>unclosed</div>',
    css: '.card { display flex }',
    javascript: 'function broken() {',
  });

  const { diagnostics } = response.body.data.submission;
  assert.ok(diagnostics.html.some((entry) => entry.code === 'UNCLOSED_ELEMENT'));
  assert.ok(diagnostics.css.some((entry) => entry.code === 'CSS_INVALID_DECLARATION'));
  assert.ok(diagnostics.js.some((entry) => entry.code === 'JS_UNBALANCED_BRACKETS'));
});

test('submitted code is stored verbatim and never executed', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);

  const hostile = {
    html: '<div id="app"></div>',
    css: '.card { display: flex }',
    javascript: "require('fs').writeFileSync('/tmp/knjudge-pwned', 'x'); process.exit(1);",
  };
  const response = await student.post(`/api/exercises/${exercise._id}/submissions`).send(hostile);

  assert.equal(response.status, 201);
  const stored = await Submission.findById(response.body.data.submission.id);
  assert.equal(stored.sources.javascript, hostile.javascript, 'stored verbatim');
  assert.equal(require('node:fs').existsSync('/tmp/knjudge-pwned'), false, 'must not have executed');
  assert.ok(stored.analysis.js.riskyApis.includes('requireCall'));
});

async function seedForCompare() {
  const seeded = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  return { ...seeded, student };
}

async function submitAs(agent, exerciseId, sources) {
  const response = await agent.post(`/api/exercises/${exerciseId}/submissions`).send(sources);
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data.submission;
}

test('comparing two revisions names what was fixed and what broke', async () => {
  const { exercise, student } = await seedForCompare();

  await submitAs(student, exercise._id, {
    html: GOOD.html,
    css: '.card { display: block; }',
    javascript: '',
  });

  const second = await submitAs(student, exercise._id, {
    html: GOOD.html.replace('id="app"', 'id="root"'),
    css: '.card { display: flex; }',
    javascript: '',
  });

  const response = await student.get(`/api/submissions/${second.id}/compare`);
  assert.equal(response.status, 200, JSON.stringify(response.body));

  const body = response.body.data;
  assert.equal(body.before.revision, 1);
  assert.equal(body.after.revision, 2);


  const byTitle = Object.fromEntries(body.verdicts.map((entry) => [entry.title, entry.change]));
  assert.equal(byTitle['Card is flex'], 'fixed');
  assert.equal(byTitle['App exists'], 'broken');

  assert.equal(body.verdicts[0].change, 'broken');
});

test('the comparison carries a line diff of each source', async () => {
  const { exercise, student } = await seedForCompare();

  await submitAs(student, exercise._id, { html: GOOD.html, css: '.card { display: block; }' });
  const second = await submitAs(student, exercise._id, {
    html: GOOD.html,
    css: '.card { display: flex; }',
  });

  const response = await student.get(`/api/submissions/${second.id}/compare`);
  const { sources } = response.body.data;

  assert.equal(sources.html.changed, false, 'the HTML did not change');
  assert.equal(sources.css.changed, true);
  assert.deepEqual(sources.css.stats, { added: 1, removed: 1, unchanged: 0 });

  const inserted = sources.css.hunks[0].ops.find((op) => op.type === 'insert');
  assert.match(inserted.text, /display: flex/);
});

test('the score delta is reported alongside the verdicts', async () => {
  const { exercise, student } = await seedForCompare();

  const first = await submitAs(student, exercise._id, { html: GOOD.html, css: '' });
  const second = await submitAs(student, exercise._id, {
    html: GOOD.html,
    css: '.card { display: flex; }',
  });

  const response = await student.get(`/api/submissions/${second.id}/compare`);
  const body = response.body.data;

  assert.ok(body.scoreDelta > 0, 'fixing a test should move the score up');
  assert.equal(
    Math.round((body.after.score - body.before.score) * 100) / 100,
    body.scoreDelta,
  );
  assert.equal(body.before.score, first.score);
});

test('comparing defaults to the immediately previous revision', async () => {
  const { exercise, student } = await seedForCompare();

  await submitAs(student, exercise._id, { html: GOOD.html, css: '' });
  await submitAs(student, exercise._id, { html: GOOD.html, css: '.card { display: block; }' });
  const third = await submitAs(student, exercise._id, {
    html: GOOD.html,
    css: '.card { display: flex; }',
  });

  const response = await student.get(`/api/submissions/${third.id}/compare`);
  assert.equal(response.body.data.before.revision, 2, 'not the first revision');
});

test('an explicit target can be chosen', async () => {
  const { exercise, student } = await seedForCompare();

  const first = await submitAs(student, exercise._id, { html: GOOD.html, css: '' });
  await submitAs(student, exercise._id, { html: GOOD.html, css: '.card { display: block; }' });
  const third = await submitAs(student, exercise._id, {
    html: GOOD.html,
    css: '.card { display: flex; }',
  });

  const response = await student.get(`/api/submissions/${third.id}/compare?against=${first.id}`);
  assert.equal(response.body.data.before.revision, 1);
});

test('the oldest revision is always "before", whichever id is in the path', async () => {
  const { exercise, student } = await seedForCompare();

  const first = await submitAs(student, exercise._id, { html: GOOD.html, css: '' });
  const second = await submitAs(student, exercise._id, {
    html: GOOD.html,
    css: '.card { display: flex; }',
  });

  const response = await student.get(`/api/submissions/${first.id}/compare?against=${second.id}`);
  assert.equal(response.body.data.before.revision, 1);
  assert.equal(response.body.data.after.revision, 2);

  assert.match(response.body.data.exercise.id, /^[a-f0-9]{24}$/);
  assert.equal(response.body.data.exercise.id, String(exercise._id));
  assert.ok(response.body.data.exercise.title.length > 0);
});

test('a first submission has nothing to compare against', async () => {
  const { exercise, student } = await seedForCompare();
  const only = await submitAs(student, exercise._id, { html: GOOD.html, css: '' });

  const response = await student.get(`/api/submissions/${only.id}/compare`);

  assert.equal(response.status, 404);
  assert.equal(response.body.error.code, 'NO_PREVIOUS_SUBMISSION');
});

test('a comparison cannot be used to read another student’s work', async () => {
  const { exercise, student } = await seedForCompare();
  const intruder = await actor(app, ROLES.STUDENT);

  await submitAs(student, exercise._id, { html: GOOD.html, css: '' });
  const mine = await submitAs(student, exercise._id, { html: GOOD.html, css: '.card{display:flex}' });

  const theirs = await submitAs(intruder, exercise._id, { html: GOOD.html, css: '' });

  const response = await intruder.get(`/api/submissions/${theirs.id}/compare?against=${mine.id}`);

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'NOT_COMPARABLE');
});

test('a student cannot compare a submission that is not theirs', async () => {
  const { exercise, student } = await seedForCompare();
  const intruder = await actor(app, ROLES.STUDENT);

  await submitAs(student, exercise._id, { html: GOOD.html, css: '' });
  const second = await submitAs(student, exercise._id, { html: GOOD.html, css: '.card{display:flex}' });

  const response = await intruder.get(`/api/submissions/${second.id}/compare`);
  assert.equal(response.status, 404, 'ids must not be probeable');
});

test('staff can compare any student’s revisions', async () => {
  const { exercise, student } = await seedForCompare();
  const instructor = await actor(app, ROLES.INSTRUCTOR);

  await submitAs(student, exercise._id, { html: GOOD.html, css: '' });
  const second = await submitAs(student, exercise._id, { html: GOOD.html, css: '.card{display:flex}' });

  const response = await instructor.get(`/api/submissions/${second.id}/compare`);
  assert.equal(response.status, 200);
  assert.ok(response.body.data.verdicts.length > 0);
});
