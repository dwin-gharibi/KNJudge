'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { actor, makeExercise, makeTest } = require('../helpers/factory');
const Exercise = require('../../src/models/Exercise');
const Test = require('../../src/models/Test');
const { ROLES } = require('../../src/config/constants');

let app;

test.before(async () => {
  await db.start();
  app = createApp();
});
test.after(async () => db.stop());
test.beforeEach(async () => db.clear());

const NEW_EXERCISE = {
  title: 'Build a flexbox card',
  summary: 'Lay out a card with flexbox.',
  description: 'Build a card.',
  difficulty: 'easy',
  tags: ['css', 'flexbox'],
  starter: { html: '<div></div>', css: '', javascript: '' },
};

test('anonymous callers see only published exercises', async () => {
  await makeExercise({ title: 'Published one', published: true });
  await makeExercise({ title: 'Draft one', published: false });

  const response = await request(app).get('/api/exercises');
  assert.equal(response.status, 200);
  assert.equal(response.body.data.length, 1);
  assert.equal(response.body.data[0].title, 'Published one');
});

test('staff can list drafts, students cannot', async () => {
  await makeExercise({ title: 'Draft', published: false });

  const student = await actor(app, ROLES.STUDENT);
  const studentView = await student.get('/api/exercises?published=false');
  assert.equal(studentView.body.data.length, 0);

  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const staffView = await instructor.get('/api/exercises?published=false');
  assert.equal(staffView.body.data.length, 1);
});

test('a student requesting an unpublished exercise gets 404, not 403', async () => {
  const exercise = await makeExercise({ published: false });
  const student = await actor(app, ROLES.STUDENT);
  const response = await student.get(`/api/exercises/${exercise._id}`);
  assert.equal(response.status, 404);
  assert.equal(response.body.error.code, 'EXERCISE_NOT_FOUND');
});

test('an exercise is readable by id and by slug', async () => {
  const exercise = await makeExercise({ title: 'Slug Test' });
  const byId = await request(app).get(`/api/exercises/${exercise._id}`);
  const bySlug = await request(app).get(`/api/exercises/${exercise.slug}`);
  assert.equal(byId.status, 200);
  assert.equal(bySlug.status, 200);
  assert.equal(byId.body.data.exercise.id, bySlug.body.data.exercise.id);
});

test('the reference solution is hidden from students and visible to staff', async () => {
  const exercise = await makeExercise();

  const student = await actor(app, ROLES.STUDENT);
  const studentView = await student.get(`/api/exercises/${exercise._id}`);
  assert.equal(studentView.body.data.exercise.solution, undefined);

  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const staffView = await instructor.get(`/api/exercises/${exercise._id}`);
  assert.ok(staffView.body.data.exercise.solution.html.length > 0);
});

test('listing supports search, tag and difficulty filters plus pagination', async () => {
  await makeExercise({ title: 'Flexbox layout', tags: ['css'], difficulty: 'easy' });
  await makeExercise({ title: 'Grid gallery', tags: ['css', 'grid'], difficulty: 'hard' });
  await makeExercise({ title: 'Event handling', tags: ['javascript'], difficulty: 'medium' });

  const search = await request(app).get('/api/exercises?search=grid');
  assert.equal(search.body.data.length, 1);

  const byTag = await request(app).get('/api/exercises?tag=css');
  assert.equal(byTag.body.data.length, 2);

  const byDifficulty = await request(app).get('/api/exercises?difficulty=hard');
  assert.equal(byDifficulty.body.data.length, 1);

  const paged = await request(app).get('/api/exercises?limit=2&page=1');
  assert.equal(paged.body.data.length, 2);
  assert.equal(paged.body.pagination.total, 3);
  assert.equal(paged.body.pagination.totalPages, 2);
  assert.equal(paged.body.pagination.hasNext, true);
});

test('a regex in the search box is escaped, not executed', async () => {
  await makeExercise({ title: 'Normal title' });
  const response = await request(app).get('/api/exercises?search=.*');
  assert.equal(response.status, 200);
  assert.equal(response.body.data.length, 0, 'the search term must be a literal');
});

test('a signed-in student sees their own progress on each exercise', async () => {
  const exercise = await makeExercise();
  await makeTest(exercise, { kind: 'html.element-exists', config: { selector: '#app' } });
  const student = await actor(app, ROLES.STUDENT);

  await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: '<div id="app"></div>', css: '', javascript: '' });

  const response = await student.get('/api/exercises');
  assert.equal(response.body.data[0].myProgress.attempts, 1);
  assert.equal(response.body.data[0].myProgress.bestScore, 100);
  assert.equal(response.body.data[0].myProgress.solved, true);
});

test('a student cannot create an exercise', async () => {
  const student = await actor(app, ROLES.STUDENT);
  const response = await student.post('/api/exercises').send(NEW_EXERCISE);
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'INSUFFICIENT_RANK');
});

test('an instructor creates an exercise, unpublished, with a generated slug', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const response = await instructor.post('/api/exercises').send(NEW_EXERCISE);

  assert.equal(response.status, 201);
  assert.equal(response.body.data.exercise.slug, 'build-a-flexbox-card');
  assert.equal(response.body.data.exercise.published, false, 'new exercises start as drafts');
});

test('slugs stay unique across exercises with the same title', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const first = await instructor.post('/api/exercises').send(NEW_EXERCISE);
  const second = await instructor.post('/api/exercises').send(NEW_EXERCISE);
  assert.notEqual(first.body.data.exercise.slug, second.body.data.exercise.slug);
  assert.equal(second.body.data.exercise.slug, 'build-a-flexbox-card-2');
});

test('a Persian-only title still produces a usable slug', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const response = await instructor.post('/api/exercises')
    .send({ ...NEW_EXERCISE, title: 'کارت پروفایل با فلکس‌باکس' });
  assert.equal(response.status, 201);
  assert.match(response.body.data.exercise.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test('creation validates its input', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const response = await instructor.post('/api/exercises').send({ title: 'x', difficulty: 'impossible' });
  assert.equal(response.status, 422);
  assert.deepEqual(response.body.error.details.map((detail) => detail.field).sort(), ['difficulty', 'title']);
});

test('a TA may edit only their own exercises', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const ta = await actor(app, ROLES.TA);

  const theirs = await makeExercise({ author: ta.model });
  const someoneElses = await makeExercise({ author: instructor.model });

  const own = await ta.patch(`/api/exercises/${theirs._id}`).send({ title: 'Renamed by TA' });
  assert.equal(own.status, 200);
  assert.equal(own.body.data.exercise.title, 'Renamed by TA');

  const other = await ta.patch(`/api/exercises/${someoneElses._id}`).send({ title: 'Nope' });
  assert.equal(other.status, 403);
  assert.equal(other.body.error.code, 'NOT_EXERCISE_OWNER');
});

test('publishing requires at least one test', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model, published: false });

  const withoutTests = await instructor.patch(`/api/exercises/${exercise._id}/publish`).send({ published: true });
  assert.equal(withoutTests.status, 400);
  assert.equal(withoutTests.body.error.code, 'NO_TESTS');

  await makeTest(exercise, { kind: 'html.element-exists', config: { selector: '#app' } });
  const withTests = await instructor.patch(`/api/exercises/${exercise._id}/publish`).send({ published: true });
  assert.equal(withTests.status, 200);
  assert.equal(withTests.body.data.exercise.published, true);
  assert.ok(withTests.body.data.exercise.publishedAt);
});

test('deleting an exercise with submissions is refused without an admin force', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  await makeTest(exercise, { kind: 'html.element-exists', config: { selector: '#app' } });

  const student = await actor(app, ROLES.STUDENT);
  await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: '<div id="app"></div>', css: '', javascript: '' });

  const blocked = await instructor.delete(`/api/exercises/${exercise._id}`);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'EXERCISE_HAS_SUBMISSIONS');

  const admin = await actor(app, ROLES.ADMIN);
  const forced = await admin.delete(`/api/exercises/${exercise._id}?force=true`);
  assert.equal(forced.status, 204);
  assert.equal(await Exercise.countDocuments(), 0);
  assert.equal(await Test.countDocuments(), 0, 'tests must be cascaded');
});

test('an exercise with no submissions deletes cleanly', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  const response = await instructor.delete(`/api/exercises/${exercise._id}`);
  assert.equal(response.status, 204);
});

test('validating an exercise against its own solution reports broken tests', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });

  await makeTest(exercise, { kind: 'html.element-exists', config: { selector: '#app' }, title: 'good' });
  const passing = await instructor.post(`/api/exercises/${exercise._id}/validate`).send({});
  assert.equal(passing.status, 200);
  assert.equal(passing.body.data.valid, true);

  await makeTest(exercise, { kind: 'html.element-exists', config: { selector: '#does-not-exist' }, title: 'broken' });
  const failing = await instructor.post(`/api/exercises/${exercise._id}/validate`).send({});
  assert.equal(failing.body.data.valid, false);
  assert.equal(failing.body.data.failing.length, 1);
  assert.equal(failing.body.data.failing[0].title, 'broken');
});

test('the assertion catalogue is served with a schema for each kind', async () => {
  const response = await request(app).get('/api/tests/catalogue');
  assert.equal(response.status, 200);
  assert.ok(response.body.data.catalogue.length > 15);
  for (const entry of response.body.data.catalogue) {
    assert.ok(entry.kind && entry.label.fa && entry.label.en && Array.isArray(entry.fields));
  }
});

test('creating a test validates the assertion configuration', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });

  const badSelector = await instructor.post(`/api/exercises/${exercise._id}/tests`).send({
    title: 'Broken', kind: 'html.element-exists', config: { selector: 'div >' },
  });
  assert.equal(badSelector.status, 422);
  assert.equal(badSelector.body.error.details[0].field, 'selector');

  const badKind = await instructor.post(`/api/exercises/${exercise._id}/tests`).send({
    title: 'Broken', kind: 'not.a.kind', config: {},
  });
  assert.equal(badKind.status, 422);

  const good = await instructor.post(`/api/exercises/${exercise._id}/tests`).send({
    title: 'App exists', kind: 'html.element-exists', config: { selector: '#app', min: 1 }, weight: 3,
  });
  assert.equal(good.status, 201);
  assert.equal(good.body.data.test.weight, 3);
  assert.equal(good.body.data.test.mode, 'static');
});

test('hidden tests are redacted for students but complete for staff', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  await makeTest(exercise, {
    title: 'Secret check', kind: 'html.element-exists', config: { selector: '#secret' }, hidden: true, weight: 5,
  });

  const student = await actor(app, ROLES.STUDENT);
  const studentView = await student.get(`/api/exercises/${exercise._id}/tests`);
  const [studentTest] = studentView.body.data.tests;
  assert.equal(studentTest.title, 'Hidden test');
  assert.equal(studentTest.kind, null);
  assert.equal(studentTest.config, undefined);
  assert.equal(studentTest.weight, 5, 'the weight is still shown so the score adds up');

  const staffView = await instructor.get(`/api/exercises/${exercise._id}/tests`);
  assert.equal(staffView.body.data.tests[0].title, 'Secret check');
  assert.equal(staffView.body.data.tests[0].config.selector, '#secret');
});

test('runtime tests expose their config to students, because the browser runs them', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  await makeTest(exercise, {
    title: 'Click behaviour',
    kind: 'runtime.behavior',
    config: {
      steps: [{ action: 'click', selector: '#go' }],
      assertSelector: '#out', assertType: 'text', assertMode: 'equals', assertValue: 'done',
    },
  });

  const student = await actor(app, ROLES.STUDENT);
  const response = await student.get(`/api/exercises/${exercise._id}/tests`);
  const [runtimeTest] = response.body.data.tests;
  assert.equal(runtimeTest.mode, 'runtime');
  assert.ok(runtimeTest.config.steps.length === 1);
});

test('tests can be updated, reordered and deleted', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  const first = await makeTest(exercise, { title: 'First', order: 0 });
  const second = await makeTest(exercise, { title: 'Second', order: 1 });

  const updated = await instructor.patch(`/api/tests/${first._id}`).send({ title: 'Renamed', weight: 4 });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.test.title, 'Renamed');
  assert.equal(updated.body.data.test.weight, 4);

  const reordered = await instructor.patch(`/api/exercises/${exercise._id}/tests/reorder`)
    .send({ order: [String(second._id), String(first._id)] });
  assert.equal(reordered.status, 200);
  assert.equal(reordered.body.data.tests[0].id, String(second._id));

  const deleted = await instructor.delete(`/api/tests/${first._id}`);
  assert.equal(deleted.status, 204);
  assert.equal(await Test.countDocuments({ exercise: exercise._id }), 1);
});

test('reorder refuses ids that belong to another exercise', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  const otherExercise = await makeExercise({ author: instructor.model });
  const foreign = await makeTest(otherExercise);

  const response = await instructor.patch(`/api/exercises/${exercise._id}/tests/reorder`)
    .send({ order: [String(foreign._id)] });
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'UNKNOWN_TEST_IDS');
});

test('test preview evaluates an unsaved assertion without persisting it', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const response = await instructor.post('/api/tests/preview').send({
    kind: 'css.declaration',
    config: { selector: '.card', property: 'display', mode: 'equals', value: 'flex' },
    html: '<div class="card"></div>',
    css: '.card { display: flex }',
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.data.result.passed, true);
  assert.equal(await Test.countDocuments(), 0, 'preview must not create a test');
});

test('the exercise test count and weight stay in sync', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });

  await instructor.post(`/api/exercises/${exercise._id}/tests`)
    .send({ title: 'App exists', kind: 'html.element-exists', config: { selector: '#app' }, weight: 2 });
  await instructor.post(`/api/exercises/${exercise._id}/tests`)
    .send({ title: 'Body exists', kind: 'html.element-exists', config: { selector: 'body' }, weight: 3 });

  const response = await instructor.get(`/api/exercises/${exercise._id}`);
  assert.equal(response.body.data.exercise.stats.testCount, 2);
  assert.equal(response.body.data.exercise.stats.totalWeight, 5);
});

test('fixing a broken test and regrading corrects the stored scores', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });

  const broken = await makeTest(exercise, {
    title: 'App exists',
    kind: 'html.element-exists',
    config: { selector: '#ap' },
    weight: 5,
  });
  await makeTest(exercise, { title: 'Has a body', kind: 'html.element-exists', config: { selector: 'body' }, weight: 5 });

  const student = await actor(app, ROLES.STUDENT);
  const page = '<!DOCTYPE html><html lang="en"><head><title>t</title></head><body><div id="app"></div></body></html>';
  const submitted = await student.post(`/api/exercises/${exercise._id}/submissions`).send({ html: page });

  assert.equal(submitted.status, 201);
  assert.equal(submitted.body.data.submission.score, 50, 'the broken test drags it to half marks');

  const fixed = await instructor.patch(`/api/tests/${broken._id}`).send({ config: { selector: '#app' } });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));

  const stale = await student.get(`/api/submissions/${submitted.body.data.submission.id}`);
  assert.equal(stale.body.data.submission.score, 50, 'nothing regrades on its own');

  const regrade = await instructor.post(`/api/exercises/${exercise._id}/regrade`).send({});
  assert.equal(regrade.status, 200, JSON.stringify(regrade.body));
  assert.equal(regrade.body.data.total, 1);
  assert.equal(regrade.body.data.changed, 1);
  assert.deepEqual(regrade.body.data.changes[0].before, 50);
  assert.deepEqual(regrade.body.data.changes[0].after, 100);

  const corrected = await student.get(`/api/submissions/${submitted.body.data.submission.id}`);
  assert.equal(corrected.body.data.submission.score, 100);
});

test('regrading preserves browser-reported runtime verdicts', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });

  await makeTest(exercise, { title: 'Has a body', kind: 'html.element-exists', config: { selector: 'body' }, weight: 1 });
  const runtime = await makeTest(exercise, {
    title: 'Clicking writes the output',
    kind: 'runtime.behavior',
    config: {
      steps: [{ action: 'click', selector: '#go', value: '' }],
      assertSelector: '#out',
      assertType: 'text',
      assertMode: 'equals',
      assertValue: 'done',
      timeoutMs: 2000,
    },
    weight: 4,
  });

  const student = await actor(app, ROLES.STUDENT);
  const page = '<!DOCTYPE html><html lang="en"><head><title>t</title></head>'
    + '<body><button id="go">Go</button><p id="out"></p></body></html>';
  const submitted = await student.post(`/api/exercises/${exercise._id}/submissions`).send({ html: page });
  const id = submitted.body.data.submission.id;

  const withRuntime = await student.post(`/api/submissions/${id}/run-tests`).send({
    observations: [{ test: String(runtime._id), observed: { exists: true, value: 'done' }, durationMs: 12 }],
  });
  assert.equal(withRuntime.status, 200);
  const runtimeResult = withRuntime.body.data.submission.results.find((r) => r.test === String(runtime._id));
  assert.equal(runtimeResult.passed, true);
  assert.equal(runtimeResult.pending, false);

  await instructor.post(`/api/exercises/${exercise._id}/regrade`).send({});

  const after = await student.get(`/api/submissions/${id}`);
  const preserved = after.body.data.submission.results.find((r) => r.test === String(runtime._id));
  assert.equal(preserved.pending, false, 'the runtime verdict must survive a regrade');
  assert.equal(preserved.passed, true);
});

test('regrading drops results for tests the author has removed', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });

  await makeTest(exercise, { title: 'Body', kind: 'html.element-exists', config: { selector: 'body' }, weight: 1 });
  const doomed = await makeTest(exercise, { title: 'Doomed', kind: 'html.element-exists', config: { selector: 'main' }, weight: 1 });

  const student = await actor(app, ROLES.STUDENT);
  const page = '<!DOCTYPE html><html lang="en"><head><title>t</title></head><body><main></main></body></html>';
  const submitted = await student.post(`/api/exercises/${exercise._id}/submissions`).send({ html: page });
  assert.equal(submitted.body.data.submission.totals.total, 2);

  await instructor.delete(`/api/tests/${doomed._id}`);
  await instructor.post(`/api/exercises/${exercise._id}/regrade`).send({});

  const after = await student.get(`/api/submissions/${submitted.body.data.submission.id}`);
  assert.equal(after.body.data.submission.totals.total, 1);
  assert.ok(!after.body.data.submission.results.some((r) => r.test === String(doomed._id)));
});

test('regrading refuses an exercise with no active tests', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });

  const response = await instructor.post(`/api/exercises/${exercise._id}/regrade`).send({});

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'NO_TESTS');
});

test('a student cannot regrade', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  const student = await actor(app, ROLES.STUDENT);

  const response = await student.post(`/api/exercises/${exercise._id}/regrade`).send({});
  assert.equal(response.status, 403);
});

test('duplicating copies the exercise and its tests as a draft', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({
    author: instructor.model,
    title: 'Flexbox Card',
    dueAt: new Date('2026-01-01T00:00:00Z'),
  });
  await makeTest(exercise, { title: 'One', kind: 'html.element-exists', config: { selector: 'body' }, weight: 2 });
  await makeTest(exercise, { title: 'Two', kind: 'html.element-exists', config: { selector: 'div' }, weight: 3 });

  const response = await instructor.post(`/api/exercises/${exercise._id}/duplicate`).send({});

  assert.equal(response.status, 201, JSON.stringify(response.body));
  const copy = response.body.data.exercise;

  assert.equal(copy.title, 'Flexbox Card (copy)');
  assert.notEqual(copy.slug, exercise.slug, 'the slug must be unique');
  assert.equal(copy.published, false, 'a duplicate is always a draft');
  assert.equal(copy.dueAt, null, 'last term’s deadline must not carry over');
  assert.equal(response.body.data.tests, 2);

  const tests = await instructor.get(`/api/exercises/${copy.id}/tests`);
  assert.equal(tests.body.data.tests.length, 2);
  assert.deepEqual(tests.body.data.tests.map((t) => t.title).sort(), ['One', 'Two']);
});

test('a duplicate carries no submissions from the original', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  await makeTest(exercise, { kind: 'html.element-exists', config: { selector: 'body' } });

  const student = await actor(app, ROLES.STUDENT);
  await student.post(`/api/exercises/${exercise._id}/submissions`)
    .send({ html: '<!DOCTYPE html><html lang="en"><head><title>t</title></head><body></body></html>' });

  const response = await instructor.post(`/api/exercises/${exercise._id}/duplicate`).send({});
  const copy = response.body.data.exercise;

  assert.equal(copy.stats.submissionCount, 0);
  const submissions = await instructor.get(`/api/exercises/${copy.id}/submissions`);
  assert.equal(submissions.body.data.length, 0);
});

test('a duplicate can be given its own title', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  await makeTest(exercise, { kind: 'html.element-exists', config: { selector: 'body' } });

  const response = await instructor.post(`/api/exercises/${exercise._id}/duplicate`)
    .send({ title: 'Flexbox Card — autumn term' });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.exercise.title, 'Flexbox Card — autumn term');
});

test('the duplicate belongs to whoever made it', async () => {
  const author = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: author.model });
  await makeTest(exercise, { kind: 'html.element-exists', config: { selector: 'body' } });

  const otherInstructor = await actor(app, ROLES.INSTRUCTOR);
  const response = await otherInstructor.post(`/api/exercises/${exercise._id}/duplicate`).send({});

  assert.equal(response.status, 201);
  assert.equal(response.body.data.exercise.author.id ?? response.body.data.exercise.author,
    String(otherInstructor.model._id));
});
