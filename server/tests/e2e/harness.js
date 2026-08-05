'use strict';

const http = require('node:http');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');

let server = null;
let memoryServer = null;
let mongoose = null;

async function startServer() {
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';
  process.env.RATE_LIMIT_ENABLED = 'false';
  process.env.BCRYPT_ROUNDS = '4';
  process.env.JWT_ACCESS_SECRET = 'e2e-access-secret-long-enough-for-the-config-check-x';
  process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret-long-enough-for-the-config-check';
  process.env.AUTH_COOKIE_SECURE = 'false';

  if (process.env.MONGODB_URI_TEST) {
    const worker = process.env.TEST_PARALLEL_INDEX ?? process.env.TEST_WORKER_INDEX ?? '0';
    const url = new URL(process.env.MONGODB_URI_TEST);
    url.pathname = `/${(url.pathname.replace(/^\//, '') || 'knjudge-e2e')}-w${worker}`;
    process.env.MONGODB_URI = url.toString();
  } else {
    const { MongoMemoryServer } = require(path.join(ROOT, 'node_modules', 'mongodb-memory-server'));
    memoryServer = await MongoMemoryServer.create({
      binary: { version: process.env.MONGOMS_VERSION || '7.0.14' },
      instance: { dbName: 'knjudge-e2e' },
    });
    process.env.MONGODB_URI = memoryServer.getUri();
  }

  mongoose = require('mongoose');
  const db = require('../../src/config/db');
  await db.connect(process.env.MONGODB_URI);

  if (process.env.MONGODB_URI_TEST) await mongoose.connection.dropDatabase().catch(() => {});

  const accounts = await seed();

  const createApp = require('../../src/app');
  const app = createApp();

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  return { baseUrl: `http://127.0.0.1:${port}`, accounts };
}

async function stopServer() {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongoose && mongoose.connection.readyState !== 0) {
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
  if (memoryServer) await memoryServer.stop();
  server = null;
  memoryServer = null;
}

const PASSWORD = 'Passw0rd123';

async function seed() {
  const User = require('../../src/models/User');
  const Exercise = require('../../src/models/Exercise');
  const Test = require('../../src/models/Test');
  const { validateConfig } = require('../../src/services/grader/assertions');

  const people = [
    { key: 'admin', name: 'System Administrator', email: 'admin@e2e.test', role: 'admin' },
    { key: 'instructor', name: 'Maryam Rezaei', email: 'instructor@e2e.test', role: 'instructor' },
    { key: 'student', name: 'Dwin Gharibi', email: 'dwin@e2e.test', role: 'student', studentId: '40011234' },
    { key: 'student2', name: 'Negin Sharifi', email: 'student2@e2e.test', role: 'student', studentId: '40011235' },
  ];

  const accounts = {};
  for (const person of people) {
    const user = new User({
      name: person.name,
      email: person.email,
      role: person.role,
      studentId: person.studentId || null,
      locale: 'en',
    });
    await user.setPassword(PASSWORD);
    await user.save();
    accounts[person.key] = { ...person, password: PASSWORD, id: String(user._id) };
  }

  const instructor = await User.findOne({ email: 'instructor@e2e.test' });

  const exercise = await Exercise.create({
    title: 'Click Counter',
    slug: 'click-counter',
    summary: 'Build a button that increments a counter.',
    description: 'Create a `#count` element starting at `0` and an `#increment` button.\n\n- Use `addEventListener`\n- Use `textContent`',
    difficulty: 'easy',
    tags: ['javascript', 'dom'],
    starter: {
      html: '<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Counter</title></head>\n<body>\n  <!-- build here -->\n</body>\n</html>',
      css: '',
      javascript: '',
    },
    solution: {
      html: '<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Counter</title></head>\n<body>\n  <span id="count">0</span>\n  <button id="increment">Add</button>\n</body>\n</html>',
      css: '#count { font-size: 2rem; }',
      javascript: "const out = document.querySelector('#count');\ndocument.querySelector('#increment').addEventListener('click', () => {\n  out.textContent = String(Number(out.textContent) + 1);\n});",
    },
    author: instructor._id,
    published: true,
    publishedAt: new Date(),
    order: 0,
  });

  const tests = [
    { title: 'Counter element exists', kind: 'html.element-exists', config: { selector: '#count', min: 1 }, weight: 2 },
    { title: 'Starts at zero', kind: 'html.text', config: { selector: '#count', mode: 'equals', value: '0', index: 0 }, weight: 2 },
    { title: 'Increment button exists', kind: 'html.element-exists', config: { selector: '#increment', min: 1 }, weight: 2 },
    { title: 'Registers a click listener', kind: 'js.event-listener', config: { events: ['click'], mode: 'all' }, weight: 2 },
    { title: 'Uses textContent', kind: 'js.uses-api', config: { apis: ['textContent'], mode: 'all' }, weight: 2 },
    {
      title: 'Clicking increments to 1',
      kind: 'runtime.behavior',
      config: {
        steps: [{ action: 'click', selector: '#increment' }],
        assertSelector: '#count',
        assertType: 'text',
        assertMode: 'equals',
        assertValue: '1',
        timeoutMs: 2000,
      },
      weight: 4,
    },
    {
      title: 'Three clicks increment to 3',
      kind: 'runtime.behavior',
      config: {
        steps: [
          { action: 'click', selector: '#increment' },
          { action: 'click', selector: '#increment' },
          { action: 'click', selector: '#increment' },
        ],
        assertSelector: '#count',
        assertType: 'text',
        assertMode: 'equals',
        assertValue: '3',
        timeoutMs: 2000,
      },
      weight: 3,
    },
  ];

  for (const [order, definition] of tests.entries()) {
    const { config } = validateConfig(definition.kind, definition.config);
    await Test.create({
      exercise: exercise._id,
      title: definition.title,
      kind: definition.kind,
      config,
      weight: definition.weight,
      order,
      active: true,
      createdBy: instructor._id,
    });
  }

  await Exercise.create({
    title: 'Flexbox Card',
    slug: 'flexbox-card',
    summary: 'Lay out a card using flexbox.',
    description: 'Give `.card` `display: flex`.',
    difficulty: 'medium',
    tags: ['css', 'flexbox'],
    starter: { html: '<div class="card"></div>', css: '', javascript: '' },
    solution: { html: '<div class="card"><b>a</b><b>b</b></div>', css: '.card { display: flex; gap: 8px; }', javascript: '' },
    author: instructor._id,
    published: true,
    publishedAt: new Date(),
    order: 1,
  });

  const flexbox = await Exercise.findOne({ slug: 'flexbox-card' });
  const { config: flexConfig } = validateConfig('css.declaration', {
    selector: '.card', property: 'display', mode: 'equals', value: 'flex',
  });
  await Test.create({
    exercise: flexbox._id,
    title: 'Card uses flexbox',
    kind: 'css.declaration',
    config: flexConfig,
    weight: 1,
    order: 0,
    active: true,
    createdBy: instructor._id,
  });

  const Submission = require('../../src/models/Submission');
  const Result = require('../../src/models/Result');
  const { grade } = require('../../src/services/grader');

  const student = await User.findOne({ email: 'dwin@e2e.test' });
  const seededTests = await Test.find({ exercise: exercise._id, active: true }).sort({ order: 1 });
  const report = grade(exercise.solution, seededTests, { scorePolicy: exercise.scorePolicy });

  const submission = new Submission({
    exercise: exercise._id,
    student: student._id,
    revision: 1,
    sources: exercise.solution,
    score: report.score,
    verifiedScore: report.verifiedScore,
    runtimeScore: report.runtimeScore,
    coverage: report.coverage,
    scorePolicy: report.scorePolicy,
    totals: report.totals,
    results: report.results.map((entry) => ({ ...entry, source: 'server' })),
    diagnostics: report.diagnostics,
    analysis: report.analysis,
    gradingDurationMs: report.durationMs,
    gradedAt: report.gradedAt,
    status: report.totals.pending > 0 ? 'pending-runtime' : 'graded',
    timeSpentMs: 12 * 60_000,
  });
  await submission.save();
  await Result.replaceForSubmission(submission);

  const workerExercise = await Exercise.create({
    title: 'Final Project',
    slug: 'final-project',
    summary: 'Submit a project archive; a suite runs against it.',
    description: 'Upload your project as a ZIP.',
    difficulty: 'hard',
    tags: ['project'],
    submissionMode: 'upload',
    judge: { type: 'command', config: { command: 'node run.js', reportFormat: 'junit' } },
    author: instructor._id,
    published: true,
    publishedAt: new Date(),
    order: 9,
  });

  const { config: caseConfig } = validateConfig('command.case', { testName: 'the project builds' });
  const workerTest = await Test.create({
    exercise: workerExercise._id,
    title: 'The project builds',
    kind: 'command.case',
    config: caseConfig,
    weight: 5,
    order: 0,
    active: true,
    createdBy: instructor._id,
  });

  const workerSubmission = await Submission.create({
    exercise: workerExercise._id,
    student: student._id,
    revision: 1,
    sources: { html: '', css: '', javascript: '' },
    status: 'pending-runtime',
  });

  const { enqueueForSubmission } = require('../../src/services/judge/queue.service');
  await enqueueForSubmission(workerSubmission, workerExercise, [workerTest]);

  const { refreshExerciseStats } = require('../../src/controllers/exercise.controller');
  await refreshExerciseStats(exercise._id);
  await refreshExerciseStats(flexbox._id);
  await refreshExerciseStats(workerExercise._id);

  accounts.exercise = {
    id: String(exercise._id),
    slug: exercise.slug,
    title: exercise.title,
    testCount: tests.length,
  };
  accounts.seededSubmission = { id: String(submission._id), owner: String(student._id) };
  accounts.workerExercise = { id: String(workerExercise._id), slug: workerExercise.slug };
  accounts.solution = exercise.solution;
  return accounts;
}

async function openWorkspaceFile(page, filename) {
  const row = page.locator(`.file-tree__row[data-path="${filename}"]`);
  if (await row.count()) {
    await row.first().click({ position: { x: 8, y: 8 } });
  } else {
    await page.locator(`.editor-tab:has-text("${filename}")`).first().click();
  }
  await page.waitForTimeout(150);
}

module.exports = { startServer, stopServer, PASSWORD, openWorkspaceFile };
