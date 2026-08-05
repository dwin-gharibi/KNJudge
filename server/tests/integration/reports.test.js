'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { actor, makeExercise, makeTest } = require('../helpers/factory');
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

async function seedExercise() {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });

  await makeTest(exercise, {
    title: 'App exists', kind: 'html.element-exists', config: { selector: '#app' }, weight: 2, order: 0,
  });
  await makeTest(exercise, {
    title: 'Card is flex',
    kind: 'css.declaration',
    config: { selector: '.card', property: 'display', mode: 'equals', value: 'flex' },
    weight: 3,
    order: 1,
  });
  await makeTest(exercise, {
    title: 'Clicking the button writes the result',
    kind: 'runtime.behavior',
    config: {
      steps: [{ action: 'click', selector: '#go', value: '' }],
      assertSelector: '#out',
      assertType: 'text',
      assertMode: 'equals',
      assertValue: 'done',
    },
    weight: 4,
    order: 2,
  });

  return { instructor, exercise };
}

test('an unverifiable runtime assertion is not reported as a weak area', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);

  const submission = await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);
  assert.equal(submission.status, 201);

  const runtimeRows = await Result.find({ mode: 'runtime' }).lean();
  assert.equal(runtimeRows.length, 1, 'the runtime assertion was recorded');
  assert.equal(runtimeRows[0].skipped, true, 'and the server left it unjudged');
  assert.equal(runtimeRows[0].passed, false);

  const report = await student.get('/api/reports/me');
  assert.equal(report.status, 200);

  const groups = report.body.data.byAssertionGroup;
  const runtime = groups.find((group) => group.group === 'runtime');
  assert.equal(runtime, undefined, `runtime must be absent, got ${JSON.stringify(groups)}`);

  const html = groups.find((group) => group.group === 'html');
  assert.ok(html, 'html group is present');
  assert.equal(html.attempts, 1);
  assert.equal(html.passes, 1);
  assert.equal(html.passRate, 100);
});

test('the cohort report applies the same exclusion', async () => {
  const { instructor, exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const report = await instructor.get('/api/reports/submissions');
  assert.equal(report.status, 200);

  const groups = report.body.data.byAssertionGroup;
  assert.equal(groups.find((group) => group.group === 'runtime'), undefined);
  assert.ok(groups.some((group) => group.group === 'css'), 'static groups survive');
});

test('a failed static assertion still counts against its group', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);

  await student.post(`/api/exercises/${exercise._id}/submissions`).send({
    ...GOOD,
    css: '.card { display: block; }',
  });

  const report = await student.get('/api/reports/me');
  const css = report.body.data.byAssertionGroup.find((group) => group.group === 'css');

  assert.ok(css, 'the css group is reported');
  assert.equal(css.attempts, 1);
  assert.equal(css.passes, 0);
  assert.equal(css.passRate, 0);
});

test('a student sees their own progress summary', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const report = await student.get('/api/reports/me');
  assert.equal(report.status, 200);

  const { summary, perExercise, timeline } = report.body.data;
  assert.equal(summary.exercisesAttempted, 1);
  assert.equal(summary.totalAttempts, 1);
  assert.equal(summary.publishedExercises, 1);
  assert.equal(perExercise.length, 1);
  assert.equal(timeline.length, 1);
  assert.ok(timeline[0].score >= 0 && timeline[0].score <= 100);
});

test('staff-only reports reject a student', async () => {
  const student = await actor(app, ROLES.STUDENT);

  for (const path of ['/api/reports/exercises', '/api/reports/submissions', '/api/reports/users']) {
    const response = await student.get(path);
    assert.equal(response.status, 403, `${path} must be staff-only`);
  }
});

test('the leaderboard is available to any signed-in user and hides nobody behind a join', async () => {
  const { exercise } = await seedExercise();
  const student = await actor(app, ROLES.STUDENT);
  await student.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const response = await student.get('/api/reports/leaderboard');
  assert.equal(response.status, 200);

  const rows = response.body.data.leaderboard ?? response.body.data.rows ?? response.body.data;
  assert.ok(Array.isArray(rows) && rows.length >= 1, 'the submitting student appears');
});

test('the hardest-assertions report ranks by pass rate', async () => {
  const { instructor, exercise } = await seedExercise();

  for (let index = 0; index < 3; index += 1) {
    const student = await actor(app, ROLES.STUDENT);
    await student.post(`/api/exercises/${exercise._id}/submissions`).send({
      ...GOOD,
      css: '.card { display: block; }',
    });
  }

  const report = await instructor.get('/api/reports/exercises');
  assert.equal(report.status, 200);

  const hardest = report.body.data.hardestTests;
  assert.ok(hardest.length >= 1, 'something was ranked');
  assert.equal(hardest[0].passRate, 0, 'the assertion everyone failed comes first');
  assert.equal(hardest[0].attempts, 3);

  assert.equal(
    hardest.find((row) => row.kind === 'runtime.behavior'),
    undefined,
    'an unverifiable assertion is never "hardest"',
  );
});

test('among equal scores, the faster solver ranks higher', async () => {
  const { exercise } = await seedExercise();

  const quick = await actor(app, ROLES.STUDENT, { name: 'دوین غریبی' });
  const slow = await actor(app, ROLES.STUDENT, { name: 'کند' });

  await quick.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ ...GOOD, timeSpentMs: 5 * 60_000 });
  await slow.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ ...GOOD, timeSpentMs: 90 * 60_000 });

  const response = await quick.get('/api/reports/leaderboard');
  assert.equal(response.status, 200);

  const rows = response.body.data.leaderboard;
  const quickRow = rows.find((row) => row.student.name === 'دوین غریبی');
  const slowRow = rows.find((row) => row.student.name === 'کند');

  assert.ok(quickRow && slowRow, 'both students should be ranked');
  assert.equal(quickRow.solved, slowRow.solved, 'the fixture must give them equal scores');
  assert.ok(quickRow.rank < slowRow.rank, 'the faster solver should rank higher');
  assert.ok(quickRow.averageTimeMs < slowRow.averageTimeMs);
});

test('a higher score outranks a faster time', async () => {
  const { exercise } = await seedExercise();

  const thorough = await actor(app, ROLES.STUDENT, { name: 'کامل' });
  const hasty = await actor(app, ROLES.STUDENT, { name: 'شتاب‌زده' });

  await thorough.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ ...GOOD, timeSpentMs: 60 * 60_000 });
  await hasty.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ ...GOOD, css: '.card { display: block; }', timeSpentMs: 60_000 });

  const rows = (await thorough.get('/api/reports/leaderboard')).body.data.leaderboard;
  const thoroughRow = rows.find((row) => row.student.name === 'کامل');
  const hastyRow = rows.find((row) => row.student.name === 'شتاب‌زده');

  assert.ok(thoroughRow.rank < hastyRow.rank, 'being right must outrank being quick');
});

test('a student with no recorded time does not win by default', async () => {
  const { exercise } = await seedExercise();

  const timed = await actor(app, ROLES.STUDENT, { name: 'زمان‌دار' });
  const untimed = await actor(app, ROLES.STUDENT, { name: 'بی‌زمان' });

  await timed.post(`/api/exercises/${exercise._id}/submissions`).send({ ...GOOD, timeSpentMs: 20 * 60_000 });
  await untimed.post(`/api/exercises/${exercise._id}/submissions`).send(GOOD);

  const rows = (await timed.get('/api/reports/leaderboard')).body.data.leaderboard;
  const timedRow = rows.find((row) => row.student.name === 'زمان‌دار');
  const untimedRow = rows.find((row) => row.student.name === 'بی‌زمان');

  assert.ok(timedRow.rank < untimedRow.rank,
    'an unmeasured time must sort last among equals, not first');
});
