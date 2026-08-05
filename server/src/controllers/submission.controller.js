'use strict';

const mongoose = require('mongoose');
const Submission = require('../models/Submission');
const Exercise = require('../models/Exercise');
const Test = require('../models/Test');
const Result = require('../models/Result');
const Asset = require('../models/Asset');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { ok, created, paginated } = require('../utils/http');
const { parsePagination, parseSort } = require('../utils/pagination');
const audit = require('../services/audit.service');
const storage = require('../services/storage.service');
const config = require('../config/env');
const { grade, mergeRuntimeResults, evaluateRuntimeObservation } = require('../services/grader');
const { getAssertion } = require('../services/grader/assertions');
const { enqueueForSubmission } = require('../services/judge/queue.service');
const { readZipAsFiles } = require('../lib/archive/zip');
const { diffLines, toHunks } = require('../lib/text/diff');
const { loadExercise, refreshExerciseStats } = require('./exercise.controller');
const { SUBMISSION_STATUS, AUDIT_ACTIONS, isStaff, ROLES } = require('../config/constants');

const SORTABLE = ['createdAt', 'score', 'coverage', 'revision'];

const MAX_TREE_FILES = 60;
const MAX_TREE_PATH = 120;
const MAX_TREE_DEPTH = 6;
const TREE_EXTENSIONS = new Set(['html', 'htm', 'css', 'js', 'mjs', 'json', 'md', 'txt', 'svg']);

function normaliseFileTree(input) {
  if (!Array.isArray(input) || input.length === 0) return [];

  const seen = new Set();
  const files = [];
  let total = 0;

  for (const entry of input.slice(0, MAX_TREE_FILES)) {
    const path = String(entry?.path ?? '').trim().replace(/^\.\//, '');
    const content = String(entry?.content ?? '');

    if (!path || path.length > MAX_TREE_PATH) continue;
    if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) continue;
    if (path.includes('\\') || path.includes('//') || path.endsWith('/')) continue;

    const parts = path.split('/');
    if (parts.length > MAX_TREE_DEPTH) continue;
    if (parts.some((part) => part === '.' || part === '..' || part === '')) continue;
    if (!/^[\w.\- /]+$/.test(path)) continue;

    const extension = (parts[parts.length - 1].split('.').pop() || '').toLowerCase();
    if (!TREE_EXTENSIONS.has(extension) || !parts[parts.length - 1].includes('.')) continue;

    const key = path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    if (content.length > config.limits.maxSourceChars) {
      throw ApiError.badRequest(
        `"${path}" is ${content.length} characters; the limit is ${config.limits.maxSourceChars}.`,
        { code: 'SOURCE_TOO_LARGE', details: { field: path, limit: config.limits.maxSourceChars } },
      );
    }

    total += content.length;
    if (total > config.limits.maxTotalSourceChars) {
      throw ApiError.badRequest(
        `Your project is larger than the ${config.limits.maxTotalSourceChars} character limit.`,
        { code: 'SUBMISSION_TOO_LARGE' },
      );
    }

    files.push({ path, content });
  }

  return files;
}

function normaliseSources(body) {
  const html = String(body.html ?? '');
  const css = String(body.css ?? '');
  const javascript = String(body.javascript ?? '');

  for (const [name, value] of Object.entries({ html, css, javascript })) {
    if (value.length > config.limits.maxSourceChars) {
      throw ApiError.badRequest(
        `Your ${name.toUpperCase()} is ${value.length} characters; the limit is ${config.limits.maxSourceChars}.`,
        { code: 'SOURCE_TOO_LARGE', details: { field: name, limit: config.limits.maxSourceChars } },
      );
    }
  }
  const total = html.length + css.length + javascript.length;
  if (total > config.limits.maxTotalSourceChars) {
    throw ApiError.badRequest(
      `Your submission is ${total} characters in total; the limit is ${config.limits.maxTotalSourceChars}.`,
      { code: 'SUBMISSION_TOO_LARGE' },
    );
  }
  if (!html.trim() && !css.trim() && !javascript.trim()) {
    throw ApiError.badRequest('Your submission is empty — write some code first.', {
      code: 'EMPTY_SUBMISSION',
    });
  }
  return { html, css, javascript };
}

const ENTRY_PREFERENCE = {
  html: [/^index\.html$/i, /^(src\/|public\/|app\/)?index\.html$/i, /\.html?$/i],
  css: [/^styles?\.css$/i, /^(src\/|public\/|assets\/css\/)?styles?\.css$/i, /\.css$/i],
  javascript: [/^(app|main|script|index)\.js$/i, /^(src\/|public\/|assets\/js\/)?(app|main|script|index)\.js$/i, /\.m?js$/i],
};

function pickSources(files) {
  const names = Object.keys(files);
  const chosen = { html: '', css: '', javascript: '' };

  for (const [language, patterns] of Object.entries(ENTRY_PREFERENCE)) {
    for (const pattern of patterns) {
      const match = names
        .filter((name) => pattern.test(name))
        .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0];
      if (match) {
        chosen[language] = files[match].toString('utf8').slice(0, config.limits.maxSourceChars);
        break;
      }
    }
  }

  return chosen;
}

async function sourcesFromArchive(assetId, user) {
  if (!mongoose.Types.ObjectId.isValid(String(assetId))) {
    throw ApiError.badRequest('That is not a valid upload.', { code: 'INVALID_ASSET' });
  }

  const asset = await Asset.findById(assetId);
  if (!asset || asset.purpose !== 'submission-archive') {
    throw ApiError.badRequest('That upload cannot be submitted as a project.', {
      code: 'ASSET_WRONG_PURPOSE',
    });
  }
  if (String(asset.uploadedBy) !== String(user._id)) {
    throw ApiError.forbidden('That upload belongs to someone else.', { code: 'NOT_ASSET_OWNER' });
  }
  if (!asset.archive?.isArchive) {
    throw ApiError.badRequest('A ZIP archive is expected.', { code: 'NOT_AN_ARCHIVE' });
  }

  const buffer = await storage.read(asset);
  const files = readZipAsFiles(buffer);
  const sources = pickSources(files);

  if (!sources.html.trim() && !sources.css.trim() && !sources.javascript.trim()) {
    throw ApiError.badRequest(
      'That archive contains no HTML, CSS or JavaScript that could be graded.',
      { code: 'EMPTY_ARCHIVE', details: { entries: Object.keys(files).slice(0, 20) } },
    );
  }

  return { sources, asset };
}

function applyReport(submission, report) {
  submission.score = report.score;
  submission.verifiedScore = report.verifiedScore;
  submission.runtimeScore = report.runtimeScore;
  submission.coverage = report.coverage;
  submission.scorePolicy = report.scorePolicy;
  submission.totals = report.totals;
  submission.results = report.results.map((result) => ({
    ...result,
    test: mongoose.Types.ObjectId.isValid(String(result.test)) ? result.test : null,
    source: result.source || 'server',
  }));
  submission.diagnostics = report.diagnostics;
  submission.analysis = report.analysis;
  submission.gradingDurationMs = report.durationMs;
  submission.gradedAt = report.gradedAt;
  submission.status = report.totals.pending > 0
    ? SUBMISSION_STATUS.PENDING_RUNTIME
    : SUBMISSION_STATUS.GRADED;
  return submission;
}

const create = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user });

  if (!exercise.published && !isStaff(req.user.role)) {
    throw ApiError.notFound('Exercise not found.', { code: 'EXERCISE_NOT_FOUND' });
  }

  const mode = exercise.submissionMode || 'editor';
  const wantsArchive = Boolean(req.body.archive);

  if (wantsArchive && mode === 'editor') {
    throw ApiError.badRequest('This exercise is answered in the editor, not by uploading a project.', {
      code: 'UPLOAD_NOT_ALLOWED',
    });
  }
  if (!wantsArchive && mode === 'upload') {
    throw ApiError.badRequest('This exercise is answered by uploading a project archive.', {
      code: 'UPLOAD_REQUIRED',
    });
  }

  const archived = wantsArchive ? await sourcesFromArchive(req.body.archive, req.user) : null;
  const sources = archived ? archived.sources : normaliseSources(req.body);
  const files = archived ? [] : normaliseFileTree(req.body.files);

  const previousCount = await Submission.countDocuments({
    exercise: exercise._id,
    student: req.user._id,
  });
  if (exercise.maxSubmissions > 0 && previousCount >= exercise.maxSubmissions) {
    throw ApiError.conflict(
      `You have used all ${exercise.maxSubmissions} submissions for this exercise.`,
      { code: 'SUBMISSION_LIMIT_REACHED', details: { maxSubmissions: exercise.maxSubmissions } },
    );
  }

  const isLate = Boolean(exercise.dueAt && Date.now() > exercise.dueAt.getTime());
  if (isLate && !exercise.allowLateSubmissions) {
    throw ApiError.conflict('The deadline for this exercise has passed.', {
      code: 'DEADLINE_PASSED',
      details: { dueAt: exercise.dueAt },
    });
  }

  const tests = await Test.find({ exercise: exercise._id, active: true }).sort({ order: 1 });
  const report = grade(sources, tests, { scorePolicy: exercise.scorePolicy });

  const submission = new Submission({
    exercise: exercise._id,
    student: req.user._id,
    revision: previousCount + 1,
    sources,
    files,
    archive: archived ? archived.asset._id : null,
    late: isLate,
    timeSpentMs: Math.max(0, Math.min(Number(req.body.timeSpentMs) || 0, 1000 * 60 * 60 * 24)),
    meta: {
      ip: String(req.ip || '').slice(0, 60),
      userAgent: String(req.get('user-agent') || '').slice(0, 300),
    },
  });
  applyReport(submission, report);
  await submission.save();

  if (archived) await storage.attach(archived.asset._id, { submission: submission._id });

  await Result.replaceForSubmission(submission);
  await refreshExerciseStats(exercise._id);

  let job = null;
  try {
    job = await enqueueForSubmission(submission, exercise, tests);
  } catch (error) {
    require('../utils/logger').error('Could not queue the judge job for a submission', {
      submission: String(submission._id), message: error.message,
    });
  }

  audit.record({
    req,
    action: AUDIT_ACTIONS.SUBMISSION_CREATED,
    entityType: 'submission',
    entityId: submission._id,
    meta: {
      exercise: String(exercise._id),
      revision: submission.revision,
      score: submission.score,
      late: isLate,
    },
  });

  const pendingRuntime = report.results.filter((result) => result.pending);
  return created(res, {
    submission: submission.toStudentJSON(),
    judgeJob: job ? { id: String(job._id), judge: job.judge, status: job.status } : null,
    runtimePlan: pendingRuntime.length > 0
      ? {
        submissionId: String(submission._id),
        tests: pendingRuntime.map((result) => {
          const test = tests.find((candidate) => String(candidate._id) === String(result.test));
          return {
            id: String(result.test),
            title: result.title,
            kind: result.kind,
            weight: result.weight,
            hidden: result.hidden,
            config: test ? test.config : null,
          };
        }),
      }
      : null,
  });
});

const dryRun = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user });
  const sources = normaliseSources(req.body);
  const samplesOnly = req.query.samples === 'true';
  const filter = { exercise: exercise._id, active: true };
  if (samplesOnly) filter.sample = true;

  const tests = await Test.find(filter).sort({ order: 1 });
  if (samplesOnly && tests.length === 0) {
    throw ApiError.unprocessable('This exercise has no sample tests.', { code: 'NO_SAMPLE_TESTS' });
  }
  const report = grade(sources, tests, { scorePolicy: exercise.scorePolicy });

  return ok(res, {
    persisted: false,
    score: report.score,
    verifiedScore: report.verifiedScore,
    coverage: report.coverage,
    totals: report.totals,
    scorePolicy: exercise.scorePolicy,
    weights: report.weights,
    earned: report.earned,
    diagnostics: report.diagnostics,
    analysis: report.analysis,
    results: report.results.map((result) => (result.hidden
      ? {
        test: result.test,
        title: 'Hidden test',
        kind: null,
        hidden: true,
        mode: result.mode,
        weight: result.weight,
        passed: result.passed,
        pending: result.pending,
        expected: '',
        actual: '',
        evidence: [],
      }
      : result)),
    runtimePlan: {
      tests: tests
        .filter((test) => getAssertion(test.kind)?.mode === 'runtime')
        .map((test) => ({
          id: String(test._id),
          title: test.hidden ? 'Hidden test' : test.title,
          kind: test.kind,
          weight: test.weight,
          hidden: test.hidden,
          config: test.config,
        })),
    },
  });
});

const runTests = asyncHandler(async (req, res) => {
  const submission = await Submission.findById(req.params.id);
  if (!submission) throw ApiError.notFound('Submission not found.', { code: 'SUBMISSION_NOT_FOUND' });

  const staff = isStaff(req.user.role);
  const isOwner = String(submission.student) === String(req.user._id);
  if (!staff && !isOwner) {
    throw ApiError.notFound('Submission not found.', { code: 'SUBMISSION_NOT_FOUND' });
  }

  const exercise = await Exercise.findById(submission.exercise);
  if (!exercise) throw ApiError.notFound('Exercise not found.', { code: 'EXERCISE_NOT_FOUND' });

  const tests = await Test.find({ exercise: exercise._id, active: true }).sort({ order: 1 });
  const report = grade(submission.sources, tests, { scorePolicy: exercise.scorePolicy });

  const observations = Array.isArray(req.body?.observations) ? req.body.observations.slice(0, 100) : [];
  let merged = report;

  if (observations.length > 0) {
    const testsById = new Map(tests.map((test) => [String(test._id), test]));
    const decided = [];

    for (const observation of observations) {
      const test = testsById.get(String(observation?.test));
      if (!test) continue;
      const assertion = getAssertion(test.kind);
      if (!assertion || assertion.mode !== 'runtime') continue;

      if (test.kind === 'runtime.no-errors') {
        const errors = Array.isArray(observation.errors) ? observation.errors : [];
        decided.push({
          test: String(test._id),
          passed: errors.length === 0,
          actual: errors.length === 0
            ? 'no errors were thrown'
            : `${errors.length} error(s): ${errors.slice(0, 3).map((entry) => String(entry).slice(0, 120)).join(' | ')}`,
          evidence: errors.slice(0, 5).map((entry) => String(entry).slice(0, 200)),
          durationMs: observation.durationMs,
        });
        continue;
      }

      if (observation.error) {
        decided.push({
          test: String(test._id),
          passed: false,
          actual: `the sandbox could not complete this test: ${String(observation.error).slice(0, 200)}`,
          error: observation.error,
          durationMs: observation.durationMs,
        });
        continue;
      }

      const verdict = evaluateRuntimeObservation(test.config, observation.observed || {});
      decided.push({
        test: String(test._id),
        passed: verdict.passed,
        actual: verdict.actual,
        evidence: Array.isArray(observation.log)
          ? observation.log.slice(0, 5).map((entry) => String(entry).slice(0, 200))
          : [],
        durationMs: observation.durationMs,
      });
    }

    merged = mergeRuntimeResults(report, decided, exercise.scorePolicy);
  }

  applyReport(submission, merged);
  if (merged.runtimeMergedAt) submission.runtimeMergedAt = merged.runtimeMergedAt;
  await submission.save();

  await Result.replaceForSubmission(submission);
  await refreshExerciseStats(exercise._id);

  if (staff && !isOwner) {
    audit.record({
      req,
      action: AUDIT_ACTIONS.SUBMISSION_REGRADED,
      entityType: 'submission',
      entityId: submission._id,
      meta: { exercise: String(exercise._id), score: submission.score },
    });
  }

  return ok(res, {
    submission: staff ? submission.toStaffJSON() : submission.toStudentJSON(),
  });
});

const listMine = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const sort = parseSort(req.query, SORTABLE, { createdAt: -1 });

  const filter = { student: req.user._id };
  if (req.query.exercise && mongoose.Types.ObjectId.isValid(String(req.query.exercise))) {
    filter.exercise = req.query.exercise;
  }

  const [submissions, total] = await Promise.all([
    Submission.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate('exercise', 'title slug difficulty'),
    Submission.countDocuments(filter),
  ]);

  return paginated(res, submissions.map((submission) => submission.toListJSON()), { page, limit, total });
});

const listForExercise = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user });
  const { page, limit, skip } = parsePagination(req.query);
  const sort = parseSort(req.query, SORTABLE, { createdAt: -1 });

  const filter = { exercise: exercise._id };
  if (req.query.student && mongoose.Types.ObjectId.isValid(String(req.query.student))) {
    filter.student = req.query.student;
  }
  if (req.query.status) filter.status = String(req.query.status);
  if (req.query.minScore) {
    filter.score = mongoose.trusted({ $gte: Number(req.query.minScore) || 0 });
  }
  if (req.query.onlyLatest === 'true') {
    const latest = await Submission.aggregate([
      { $match: { exercise: exercise._id } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$student', submissionId: { $first: '$_id' } } },
    ]);
    filter._id = mongoose.trusted({ $in: latest.map((entry) => entry.submissionId) });
  }

  const [submissions, total] = await Promise.all([
    Submission.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate('student', 'name email studentId avatarSeed')
      .populate('exercise', 'title slug'),
    Submission.countDocuments(filter),
  ]);

  return paginated(res, submissions.map((submission) => submission.toListJSON()), { page, limit, total }, {
    exercise: { id: String(exercise._id), title: exercise.title, slug: exercise.slug },
  });
});

const getOne = asyncHandler(async (req, res) => {
  const submission = await Submission.findById(req.params.id)
    .populate('student', 'name email studentId avatarSeed')
    .populate('exercise', 'title slug difficulty scorePolicy');

  if (!submission) throw ApiError.notFound('Submission not found.', { code: 'SUBMISSION_NOT_FOUND' });

  const staff = isStaff(req.user.role);
  const isOwner = String(submission.student?._id || submission.student) === String(req.user._id);
  if (!staff && !isOwner) {
    throw ApiError.notFound('Submission not found.', { code: 'SUBMISSION_NOT_FOUND' });
  }

  return ok(res, { submission: staff ? submission.toStaffJSON() : submission.toStudentJSON() });
});

const compare = asyncHandler(async (req, res) => {
  const submission = await Submission.findById(req.params.id)
    .populate('exercise', 'title slug');
  if (!submission) throw ApiError.notFound('Submission not found.', { code: 'SUBMISSION_NOT_FOUND' });

  const staff = isStaff(req.user.role);
  const isOwner = String(submission.student) === String(req.user._id);
  if (!staff && !isOwner) {
    throw ApiError.notFound('Submission not found.', { code: 'SUBMISSION_NOT_FOUND' });
  }

  let other;
  if (req.query.against) {
    if (!mongoose.Types.ObjectId.isValid(String(req.query.against))) {
      throw ApiError.badRequest('That is not a valid submission id.', { code: 'INVALID_ID' });
    }
    other = await Submission.findById(req.query.against);
  } else {
    other = await Submission.findOne({
      exercise: submission.exercise._id,
      student: submission.student,
      revision: mongoose.trusted({ $lt: submission.revision }),
    }).sort({ revision: -1 });
  }

  if (!other) {
    throw ApiError.notFound('There is no earlier submission to compare against.', {
      code: 'NO_PREVIOUS_SUBMISSION',
    });
  }

  if (String(other.exercise) !== String(submission.exercise._id)
    || String(other.student) !== String(submission.student)) {
    throw ApiError.badRequest('Those two submissions are not comparable.', {
      code: 'NOT_COMPARABLE',
    });
  }

  const [before, after] = other.revision <= submission.revision
    ? [other, submission]
    : [submission, other];

  const sources = {};
  for (const language of ['html', 'css', 'javascript']) {
    const { ops, stats, truncated } = diffLines(
      before.sources?.[language] || '',
      after.sources?.[language] || '',
    );
    sources[language] = {
      changed: stats.added > 0 || stats.removed > 0,
      stats,
      truncated,
      hunks: toHunks(ops),
    };
  }

  return ok(res, {
    exercise: {
      id: String(submission.exercise._id),
      title: submission.exercise.title || '',
      slug: submission.exercise.slug || '',
    },
    before: summariseForCompare(before),
    after: summariseForCompare(after),
    scoreDelta: Math.round(((after.score || 0) - (before.score || 0)) * 100) / 100,
    verdicts: compareResults(before, after),
    sources,
  });
});

function summariseForCompare(submission) {
  return {
    id: String(submission._id),
    revision: submission.revision,
    score: submission.score,
    verifiedScore: submission.verifiedScore,
    coverage: submission.coverage,
    createdAt: submission.createdAt,
    totals: submission.totals,
  };
}

function compareResults(before, after) {
  const previous = new Map((before.results || []).map((result) => [String(result.test), result]));
  const verdicts = [];

  for (const result of after.results || []) {
    const earlier = previous.get(String(result.test));
    previous.delete(String(result.test));

    const wasPassing = earlier ? Boolean(earlier.passed) : null;
    const isPassing = result.pending ? null : Boolean(result.passed);

    let change = 'unchanged';
    if (!earlier) change = 'added';
    else if (isPassing === null || wasPassing === null) change = 'unknown';
    else if (isPassing && !wasPassing) change = 'fixed';
    else if (!isPassing && wasPassing) change = 'broken';
    else change = isPassing ? 'still-passing' : 'still-failing';

    verdicts.push({
      test: String(result.test),
      title: result.title,
      kind: result.kind,
      weight: result.weight,
      hidden: result.hidden,
      change,
      was: wasPassing,
      now: isPassing,
      expected: result.expected,
      actual: result.actual,
    });
  }

  for (const orphan of previous.values()) {
    verdicts.push({
      test: String(orphan.test),
      title: orphan.title,
      kind: orphan.kind,
      weight: orphan.weight,
      hidden: orphan.hidden,
      change: 'removed',
      was: Boolean(orphan.passed),
      now: null,
    });
  }

  const rank = {
    broken: 0, fixed: 1, 'still-failing': 2, added: 3, removed: 4, unknown: 5, 'still-passing': 6,
  };
  verdicts.sort((a, b) => (rank[a.change] ?? 9) - (rank[b.change] ?? 9));

  return verdicts;
}

const setFeedback = asyncHandler(async (req, res) => {
  const submission = await Submission.findById(req.params.id).populate('student', 'name email');
  if (!submission) throw ApiError.notFound('Submission not found.', { code: 'SUBMISSION_NOT_FOUND' });

  const { body, scoreOverride } = req.body;
  const now = new Date();

  submission.feedback = {
    body: body ?? submission.feedback?.body ?? '',
    author: req.user._id,
    scoreOverride: scoreOverride === undefined ? (submission.feedback?.scoreOverride ?? null) : scoreOverride,
    createdAt: submission.feedback?.createdAt || now,
    updatedAt: now,
  };
  await submission.save();

  audit.record({
    req,
    action: AUDIT_ACTIONS.SUBMISSION_FEEDBACK,
    entityType: 'submission',
    entityId: submission._id,
    meta: {
      student: String(submission.student?._id || submission.student),
      scoreOverride: submission.feedback.scoreOverride,
      hasBody: Boolean(submission.feedback.body),
    },
  });

  return ok(res, { submission: submission.toStaffJSON() });
});

const remove = asyncHandler(async (req, res) => {
  if (req.user.role !== ROLES.ADMIN) {
    throw ApiError.forbidden('Only an administrator can delete a submission.', { code: 'ADMIN_ONLY' });
  }
  const submission = await Submission.findById(req.params.id);
  if (!submission) throw ApiError.notFound('Submission not found.', { code: 'SUBMISSION_NOT_FOUND' });

  const exerciseId = submission.exercise;
  await Promise.all([
    Result.deleteMany({ submission: submission._id }),
    submission.deleteOne(),
  ]);
  await refreshExerciseStats(exerciseId);

  return ok(res, { deleted: true });
});

module.exports = {
  create,
  dryRun,
  runTests,
  listMine,
  listForExercise,
  getOne,
  compare,
  setFeedback,
  remove,
};
