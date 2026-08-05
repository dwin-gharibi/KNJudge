'use strict';

process.env.ENV_FILE = process.env.ENV_FILE || '.env';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const config = require('../src/config/env');
const db = require('../src/config/db');
const User = require('../src/models/User');
const Exercise = require('../src/models/Exercise');
const Test = require('../src/models/Test');
const Submission = require('../src/models/Submission');
const Result = require('../src/models/Result');
const Asset = require('../src/models/Asset');
const Group = require('../src/models/Group');
const JudgeJob = require('../src/models/JudgeJob');
const AuditLog = require('../src/models/AuditLog');
const RefreshToken = require('../src/models/RefreshToken');
const Invitation = require('../src/models/Invitation');
const storage = require('../src/services/storage.service');
const { createZip } = require('../src/lib/archive/zip');
const { enqueueForSubmission } = require('../src/services/judge/queue.service');
const { grade } = require('../src/services/grader');
const { validateConfig } = require('../src/services/grader/assertions');
const { refreshExerciseStats } = require('../src/controllers/exercise.controller');
const { ROLES, DIFFICULTY, AUDIT_ACTIONS } = require('../src/config/constants');
const logger = require('../src/utils/logger');

const { EXERCISES, sourcesFromFiles, toTree } = require('./data/exercises');
const { PEOPLE, cohort } = require('./data/people');

const ROOT = path.resolve(__dirname, '..', '..');
const CREDENTIALS_FILE = path.join(ROOT, '.provisioned-accounts.txt');

const argOf = (name, fallback) => {
  const hit = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const RESET = process.argv.includes('--reset');
const QUIET = process.argv.includes('--quiet');
const SCALE = argOf('scale', process.env.PROVISION_SCALE || 'lab');
const ADMIN_EMAIL = (argOf('admin', process.env.PROVISION_ADMIN_EMAIL) || 'admin@knjudge.local').toLowerCase();

const SCALES = {
  demo: { students: 8, maxAttempts: 2 },
  lab: { students: 32, maxAttempts: 3 },
  faculty: { students: 120, maxAttempts: 4 },
};

const say = (line) => { if (!QUIET) process.stdout.write(line); };

function generatePassword() {
  return crypto.randomBytes(18).toString('base64url');
}

function makeRandom(seed = 20260101) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

async function provisionExercise(definition, { author, order }) {
  const solutionSources = sourcesFromFiles(definition.files);
  const starterFiles = definition.starter
    ? toTree(definition.starter)
    : toTree(Object.fromEntries(Object.keys(definition.files).map((file) => [file, ''])));
  const starterSources = sourcesFromFiles(
    Object.fromEntries(starterFiles.map((file) => [file.path, file.content])),
  );

  let exercise = await Exercise.findOne({ slug: definition.slug }).select('+solution');
  if (!exercise) exercise = new Exercise({ slug: definition.slug, author: author._id });

  exercise.set({
    title: definition.title,
    summary: definition.summary,
    description: definition.description,
    difficulty: definition.difficulty,
    tags: definition.tags,
    starter: starterSources,
    starterFiles,
    solution: solutionSources,
    author: exercise.author || author._id,
    order,
    published: true,
    publishedAt: exercise.publishedAt || new Date(),
    scorePolicy: 'verified-only',
    editors: {
      html: true,
      css: Object.keys(definition.files).some((file) => file.endsWith('.css')),
      javascript: Object.keys(definition.files).some((file) => file.endsWith('.js')),
    },
  });
  await exercise.save();

  await Test.deleteMany({ exercise: exercise._id });

  const tests = [];
  for (const [index, definitionTest] of definition.tests.entries()) {
    const { config: normalised, errors } = validateConfig(definitionTest.kind, definitionTest.config);
    if (errors?.length) {
      throw new Error(
        `${definition.slug} / "${definitionTest.title}" (${definitionTest.kind}): `
        + errors.map((error) => `${error.field} — ${error.message}`).join('; '),
      );
    }

    tests.push(await Test.create({
      exercise: exercise._id,
      title: definitionTest.title,
      description: definitionTest.description || '',
      kind: definitionTest.kind,
      config: normalised,
      weight: definitionTest.weight ?? 1,
      hidden: definitionTest.hidden ?? false,
      sample: definitionTest.sample ?? false,
      order: index,
      active: true,
      createdBy: author._id,
    }));
  }

  return { exercise, tests, solutionSources };
}

const MISTAKES = [
  {
    label: 'submitted without any styling',
    apply: (files) => mapFiles(files, (path, content) => (path.endsWith('.css') ? '' : content)),
  },
  {
    label: 'used innerHTML instead of textContent',
    apply: (files) => mapFiles(files, (path, content) => (path.endsWith('.js')
      ? content.replace(/\.textContent\s*=/g, '.innerHTML =')
      : content)),
  },
  {
    label: 'dropped the required attributes',
    apply: (files) => mapFiles(files, (path, content) => (path.endsWith('.html')
      ? content.replace(/\srequired/g, '').replace(/\salt="[^"]*"/g, '')
      : content)),
  },
  {
    label: 'left var and loose equality in',
    apply: (files) => mapFiles(files, (path, content) => (path.endsWith('.js')
      ? content.replace(/\bconst\b/g, 'var').replace(/===/g, '==')
      : content)),
  },
  {
    label: 'forgot the responsive breakpoint',
    apply: (files) => mapFiles(files, (path, content) => (path.endsWith('.css')
      ? content.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
      : content)),
  },
  { label: 'a complete answer', apply: (files) => ({ ...files }) },
];

function mapFiles(files, transform) {
  return Object.fromEntries(
    Object.entries(files).map(([path, content]) => [path, transform(path, content)]),
  );
}

async function provisionWorkerExercise({ instructor, students, order }) {
  const REPORT = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="project" tests="3" failures="0">',
    '  <testcase name="the project builds"/>',
    '  <testcase name="the page renders a heading"/>',
    '  <testcase name="the stylesheet is linked"/>',
    '</testsuite>',
  ].join('\n');

  const bundle = await storage.store({
    content: createZip({
      'run.js': `require('node:fs').writeFileSync('report.xml', ${JSON.stringify(REPORT)});\n`,
      'README.md': '# Test bundle\n\nThis runs inside the isolated judge worker.\n',
    }),
    filename: 'suite.zip',
    contentType: 'application/zip',
    purpose: 'judge-bundle',
    uploadedBy: instructor._id,
  });

  const starter = await storage.store({
    content: createZip({
      'index.html': '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>Project</title>\n  <link rel="stylesheet" href="styles.css">\n</head>\n<body>\n  <h1>My project</h1>\n</body>\n</html>\n',
      'styles.css': 'body { font-family: system-ui; margin: 2rem; }\n',
      'app.js': "console.log('start');\n",
      'README.md': '# Starter project\n\nComplete the files and submit the folder as a ZIP archive.\n',
    }),
    filename: 'init.zip',
    contentType: 'application/zip',
    purpose: 'exercise-starter',
    uploadedBy: instructor._id,
  });

  let exercise = await Exercise.findOne({ slug: 'final-project' }).select('+solution');
  if (!exercise) exercise = new Exercise({ slug: 'final-project', author: instructor._id });

  exercise.set({
    title: 'Final project',
    summary: 'Submit your complete project as an archive and have a real test suite run against it.',
    description: [
      'Unlike every other exercise here, this one **executes** your code.',
      '',
      'Download the starter project, finish it, and submit the whole folder as a `zip`.',
      '',
      '- Your code never runs on the API server.',
      '- The archive is handed to an **isolated worker**: no database credentials, no network egress.',
      '- The worker only reports which tests passed. Weights and the final mark are computed on the server.',
    ].join('\n'),
    difficulty: DIFFICULTY.HARD,
    tags: ['project', 'worker'],
    submissionMode: 'upload',
    judge: {
      type: 'command',
      config: {
        bundleAsset: bundle._id,
        command: 'node run.js',
        reportFormat: 'junit',
        reportPath: 'report.xml',
        timeoutMs: 30_000,
      },
    },
    starterAsset: starter._id,
    order,
    published: true,
    publishedAt: exercise.publishedAt || new Date(),
    scorePolicy: 'verified-only',
  });
  await exercise.save();
  await storage.attach([bundle._id, starter._id], { exercise: exercise._id });

  await Test.deleteMany({ exercise: exercise._id });
  const tests = [];
  for (const [index, definition] of [
    { title: 'The project builds', testName: 'the project builds', weight: 4 },
    { title: 'The page renders a heading', testName: 'the page renders a heading', weight: 4 },
    { title: 'The stylesheet is linked', testName: 'the stylesheet is linked', weight: 2 },
  ].entries()) {
    const { config: normalised } = validateConfig('command.case', { testName: definition.testName });
    tests.push(await Test.create({
      exercise: exercise._id,
      title: definition.title,
      kind: 'command.case',
      config: normalised,
      weight: definition.weight,
      order: index,
      active: true,
      createdBy: instructor._id,
    }));
  }

  await Submission.deleteMany({ exercise: exercise._id });
  await Result.deleteMany({ exercise: exercise._id });
  await JudgeJob.deleteMany({ exercise: exercise._id });

  const student = students[0];
  const project = await storage.store({
    content: createZip({
      'index.html': '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>Project</title>\n  <link rel="stylesheet" href="styles.css">\n</head>\n<body>\n  <h1 id="title">My project</h1>\n  <p>Finished.</p>\n</body>\n</html>\n',
      'styles.css': 'body { font-family: system-ui; margin: 2rem; }\nh1 { color: #4f46e5; }\n',
      'app.js': "document.querySelector('#title').textContent = 'My project';\n",
    }),
    filename: 'project.zip',
    contentType: 'application/zip',
    purpose: 'submission-archive',
    uploadedBy: student._id,
  });

  const report = grade({ html: '', css: '', javascript: '' }, tests, { scorePolicy: exercise.scorePolicy });

  const submission = new Submission({
    exercise: exercise._id,
    student: student._id,
    revision: 1,
    sources: { html: '', css: '', javascript: '' },
    archive: project._id,
    score: report.score,
    verifiedScore: report.verifiedScore,
    coverage: report.coverage,
    scorePolicy: report.scorePolicy,
    totals: report.totals,
    results: report.results.map((result) => ({ ...result, source: 'server' })),
    status: 'pending-runtime',
    timeSpentMs: 42 * 60_000,
  });
  await submission.save();
  await storage.attach(project._id, { submission: submission._id });
  await Result.replaceForSubmission(submission);

  const job = await enqueueForSubmission(submission, exercise, tests);
  await refreshExerciseStats(exercise._id);

  return { exercise, tests, job };
}

async function main() {
  const started = Date.now();

  if (config.isProduction && RESET) {
    logger.error('Refusing to --reset a production database. There is no override for this.');
    process.exitCode = 1;
    return;
  }

  const scale = SCALES[SCALE];
  if (!scale) {
    logger.error(`Unknown scale "${SCALE}". Choose one of: ${Object.keys(SCALES).join(', ')}.`);
    process.exitCode = 1;
    return;
  }

  await db.connect();
  say(`\n  Provisioning KNJudge (${SCALE}, ${scale.students} students)\n`);
  say(`  ${'─'.repeat(62)}\n`);

  if (RESET) {
    await Promise.all([
      User.deleteMany({}), Exercise.deleteMany({}), Test.deleteMany({}),
      Submission.deleteMany({}), Result.deleteMany({}), AuditLog.deleteMany({}),
      RefreshToken.deleteMany({}), JudgeJob.deleteMany({}), Asset.deleteMany({}),
      Group.deleteMany({}), Invitation.deleteMany({}),
    ]);
    say('  reset      every collection dropped\n');
  }

  const roster = [
    ...PEOPLE.map((person) => (person.role === ROLES.ADMIN ? { ...person, email: ADMIN_EMAIL } : person)),
    ...cohort(scale.students),
  ];

  const credentials = [];
  const users = new Map();

  for (const person of roster) {
    let user = await User.findOne({ email: person.email });

    if (!user) {
      const password = person.role === ROLES.ADMIN && process.env.PROVISION_ADMIN_PASSWORD
        ? process.env.PROVISION_ADMIN_PASSWORD
        : generatePassword();

      user = new User({
        name: person.name,
        email: person.email,
        role: person.role,
        studentId: person.studentId || null,
        locale: 'en',
      });
      await user.setPassword(password);
      await user.save();
      credentials.push({ role: person.role, email: person.email, password });
    }

    users.set(person.email, user);
  }

  const admin = users.get(ADMIN_EMAIL);
  const instructor = users.get('instructor@knjudge.local');
  const ta = users.get('ta@knjudge.local');
  const students = roster
    .filter((person) => person.role === ROLES.STUDENT)
    .map((person) => users.get(person.email));

  say(`  users      ${users.size} (${students.length} students)\n`);

  const groupNames = ['Section A', 'Section B', 'Section C'];
  for (const [index, name] of groupNames.entries()) {
    const members = students.filter((_student, position) => position % groupNames.length === index);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

    await Group.findOneAndUpdate(
      { slug },
      {
        $set: {
          name,
          slug,
          term: '2026 Spring',
          description: `Web programming, ${name.toLowerCase()}`,
          owner: instructor._id,
          staff: [ta._id],
          members: members.map((member) => member._id),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }
  say(`  groups     ${groupNames.length}\n`);


  const random = makeRandom();
  const validation = [];

  for (const [index, definition] of EXERCISES.entries()) {
    const { exercise, tests, solutionSources } = await provisionExercise(definition, {
      author: instructor,
      order: index,
    });

    const report = grade(solutionSources, tests, { scorePolicy: 'verified-only' });
    const failing = report.results.filter((result) => !result.passed && !result.pending);

    validation.push({
      slug: definition.slug,
      title: definition.title,
      verifiedScore: report.verifiedScore,
      tests: tests.length,
      runtimeTests: report.totals.pending,
      failing: failing.map((result) => `${result.title} — expected ${result.expected}, got ${result.actual}`),
    });

    await Submission.deleteMany({ exercise: exercise._id });
    await Result.deleteMany({ exercise: exercise._id });

    for (const [position, student] of students.entries()) {
      if (random() < 0.18) continue;

      const attempts = 1 + Math.floor(random() * scale.maxAttempts);
      const finishesClean = random() < 0.62;

      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const last = attempt === attempts - 1;
        const mistake = last && finishesClean
          ? MISTAKES[MISTAKES.length - 1]
          : MISTAKES[Math.floor(random() * (MISTAKES.length - 1))];

        const attemptFiles = mistake.apply(definition.files);
        const sources = sourcesFromFiles(attemptFiles);
        const attemptReport = grade(sources, tests, { scorePolicy: exercise.scorePolicy });

        const daysAgo = (EXERCISES.length - index) * 2 + (attempts - attempt);
        const submission = new Submission({
          exercise: exercise._id,
          student: student._id,
          revision: attempt + 1,
          sources,
          files: toTree(attemptFiles),
          score: attemptReport.score,
          verifiedScore: attemptReport.verifiedScore,
          runtimeScore: attemptReport.runtimeScore,
          coverage: attemptReport.coverage,
          scorePolicy: attemptReport.scorePolicy,
          totals: attemptReport.totals,
          results: attemptReport.results.map((result) => ({ ...result, source: 'server' })),
          diagnostics: attemptReport.diagnostics,
          analysis: attemptReport.analysis,
          gradingDurationMs: attemptReport.durationMs,
          gradedAt: attemptReport.gradedAt,
          status: attemptReport.totals.pending > 0 ? 'pending-runtime' : 'graded',
          timeSpentMs: Math.round((6 + random() * 48) * 60_000),
          createdAt: new Date(Date.now() - daysAgo * 86_400_000),
        });
        await submission.save();
        await Result.replaceForSubmission(submission);
      }

      if (position % 8 === 0) {
        const reviewed = await Submission.findOne({ exercise: exercise._id, student: student._id })
          .sort({ score: 1 });
        if (reviewed) {
          reviewed.feedback = {
            body: FEEDBACK[Math.floor(random() * FEEDBACK.length)],
            author: ta._id,
            scoreOverride: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          await reviewed.save();
        }
      }
    }

    await refreshExerciseStats(exercise._id);
    say(`  exercise   ${String(index + 1).padStart(2)}/${EXERCISES.length}  ${definition.slug}\n`);
  }

  const worker = await provisionWorkerExercise({
    instructor, students, order: EXERCISES.length,
  });
  say(`  exercise   ${EXERCISES.length + 1}/${EXERCISES.length + 1}  final-project (worker-judged)\n`);

  await AuditLog.create([
    {
      action: AUDIT_ACTIONS.EXERCISE_CREATED,
      actor: instructor._id,
      entityType: 'exercise',
      meta: { provisioned: true, count: EXERCISES.length + 1 },
    },
    {
      action: AUDIT_ACTIONS.USER_REGISTER,
      actor: admin._id,
      entityType: 'user',
      meta: { provisioned: true, count: users.size },
    },
  ]);

  if (credentials.length > 0) {
    const lines = [
      '# KNJudge — provisioned accounts',
      `# generated ${new Date().toISOString()}`,
      '#',
      '# Each account has its own random password. This file is git-ignored and',
      '# mode 0600. Hand these out over a channel you trust, then delete it.',
      '',
      ...credentials.map((entry) => `${entry.role.padEnd(11)} ${entry.email.padEnd(38)} ${entry.password}`),
      '',
    ].join('\n');

    fs.writeFileSync(CREDENTIALS_FILE, lines, { mode: 0o600 });
    fs.chmodSync(CREDENTIALS_FILE, 0o600);
  }

  const counts = {
    users: await User.countDocuments(),
    groups: await Group.countDocuments(),
    exercises: await Exercise.countDocuments(),
    tests: await Test.countDocuments(),
    submissions: await Submission.countDocuments(),
    results: await Result.countDocuments(),
  };

  const broken = validation.filter((entry) => entry.failing.length > 0);

  say(`  ${'─'.repeat(62)}\n`);
  for (const [key, value] of Object.entries(counts)) {
    say(`  ${key.padEnd(12)} ${value}\n`);
  }

  say('\n  Reference-solution self-check\n');
  for (const entry of validation) {
    if (entry.failing.length === 0) continue;
    say(`  [FAIL] ${entry.slug}  (verified ${entry.verifiedScore}%)\n`);
    for (const failure of entry.failing) say(`         ↳ ${failure}\n`);
  }
  say(`  ${validation.length - broken.length}/${validation.length} reference solutions score 100% on their own suite\n`);

  if (credentials.length > 0) {
    say(`\n  ${credentials.length} account(s) created — passwords written to\n`);
    say(`  ${path.relative(ROOT, CREDENTIALS_FILE)} (mode 0600, git-ignored)\n`);
  } else {
    say('\n  No new accounts — every account in the roster already existed.\n');
  }

  say(`\n  Judge job for the worker exercise: ${worker.job ? String(worker.job._id) : 'not queued'}\n`);
  say(`  Finished in ${((Date.now() - started) / 1000).toFixed(1)}s\n\n`);

  await db.disconnect();
  process.exitCode = broken.length > 0 ? 1 : 0;
}

const FEEDBACK = [
  'The structure is sound. Watch your spacing and class naming — a consistent scale is easier to maintain than a good eye.',
  'This passes, but the selectors are doing more work than they need to. See how far you get with one class per block.',
  'Good use of semantic elements. Next time, check the rendered output in the browser before you submit.',
  'Careful with the cascade here: two rules are fighting and the winner is decided by source order rather than intent.',
  'Nice work on the accessibility. Adding a visible focus style would finish it off.',
];

main().catch(async (error) => {
  logger.error('Provisioning failed', { message: error.message, stack: error.stack });
  await db.disconnect().catch(() => {});
  process.exitCode = 1;
});
