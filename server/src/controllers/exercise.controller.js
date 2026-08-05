'use strict';

const mongoose = require('mongoose');
const Exercise = require('../models/Exercise');
const Test = require('../models/Test');
const Submission = require('../models/Submission');
const Asset = require('../models/Asset');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { ok, created, paginated, noContent } = require('../utils/http');
const { parsePagination, parseSort, parseBooleanFlag, parseEnum } = require('../utils/pagination');
const { escapeRegex } = require('../middleware/sanitize');
const audit = require('../services/audit.service');
const storage = require('../services/storage.service');
const settings = require('../services/settings.service');
const { grade, mergeRuntimeResults } = require('../services/grader');
const { getJudge, validateJudgeConfig } = require('../services/judge/registry');
const { DIFFICULTY, AUDIT_ACTIONS, isStaff, ROLES } = require('../config/constants');

const SORTABLE = ['createdAt', 'updatedAt', 'title', 'difficulty', 'order', 'publishedAt'];

const ASSET_FIELDS = {
  starterAsset: 'exercise-starter',
  solutionAsset: 'exercise-solution',
};

async function resolveJudge(raw) {
  const type = String(raw?.type || 'static').trim().toLowerCase();
  const definition = getJudge(type);
  if (!definition) {
    throw ApiError.unprocessable(`"${type}" is not a judge type on this instance.`, {
      code: 'UNKNOWN_JUDGE',
    });
  }

  const instance = await settings.getSettings();
  const enabled = instance.judging?.enabledJudges || [];
  if (enabled.length > 0 && !enabled.includes(type)) {
    throw ApiError.unprocessable(
      `The "${type}" judge is disabled on this instance. An administrator can enable it in settings.`,
      { code: 'JUDGE_DISABLED', details: { enabled } },
    );
  }

  const { config, errors } = validateJudgeConfig(type, raw?.config || {});
  if (errors.length > 0) {
    throw ApiError.unprocessable('The judge configuration is incomplete.', {
      code: 'INVALID_JUDGE_CONFIG',
      details: { errors },
    });
  }

  for (const field of definition.fields.filter((entry) => entry.type === 'asset')) {
    if (config[field.name] === undefined) continue;
    config[field.name] = String(await assertAsset(config[field.name], 'judge-bundle', `judge.config.${field.name}`));
  }

  return { type, config };
}

async function assertAsset(id, expectedPurpose, field) {
  if (id === null) return null;
  if (!mongoose.Types.ObjectId.isValid(String(id))) {
    throw ApiError.unprocessable(`"${field}" is not a valid asset id.`, { code: 'INVALID_ASSET' });
  }
  const asset = await Asset.findById(id).select('purpose filename');
  if (!asset) {
    throw ApiError.unprocessable(`The file for "${field}" no longer exists.`, { code: 'ASSET_NOT_FOUND' });
  }
  if (asset.purpose !== expectedPurpose) {
    throw ApiError.unprocessable(
      `"${asset.filename}" was uploaded as "${asset.purpose}", which cannot be used as ${field}.`,
      { code: 'ASSET_WRONG_PURPOSE', details: { expected: expectedPurpose, actual: asset.purpose } },
    );
  }
  return asset._id;
}

function judgeAssetIds(judge) {
  const definition = getJudge(judge?.type);
  if (!definition) return [];
  return definition.fields
    .filter((field) => field.type === 'asset')
    .map((field) => judge.config?.[field.name])
    .filter(Boolean);
}

async function resolveAssets(body) {
  const patch = {};

  for (const [field, purpose] of Object.entries(ASSET_FIELDS)) {
    if (body[field] === undefined) continue;
    patch[field] = body[field] ? await assertAsset(body[field], purpose, field) : null;
  }

  if (body.attachments !== undefined) {
    const ids = Array.isArray(body.attachments) ? body.attachments : [];
    patch.attachments = [];
    for (const id of ids) {
      patch.attachments.push(await assertAsset(id, 'exercise-attachment', 'attachments'));
    }
  }

  return patch;
}

async function loadExercise(idOrSlug, { user, withSolution = false } = {}) {
  const isObjectId = mongoose.Types.ObjectId.isValid(String(idOrSlug));
  const query = isObjectId ? { _id: idOrSlug } : { slug: String(idOrSlug).toLowerCase() };

  let finder = Exercise.findOne(query);
  if (withSolution) finder = finder.select('+solution');
  const exercise = await finder;

  if (!exercise) throw ApiError.notFound('Exercise not found.', { code: 'EXERCISE_NOT_FOUND' });
  if (!exercise.published && !isStaff(user?.role)) {
    throw ApiError.notFound('Exercise not found.', { code: 'EXERCISE_NOT_FOUND' });
  }
  return exercise;
}

async function refreshExerciseStats(exerciseId) {
  const [testAggregate] = await Test.aggregate([
    { $match: { exercise: new mongoose.Types.ObjectId(String(exerciseId)), active: true } },
    { $group: { _id: null, testCount: { $sum: 1 }, totalWeight: { $sum: '$weight' } } },
  ]);

  const [submissionAggregate] = await Submission.aggregate([
    { $match: { exercise: new mongoose.Types.ObjectId(String(exerciseId)) } },
    {
      $group: {
        _id: null,
        submissionCount: { $sum: 1 },
        solvers: { $addToSet: '$student' },
        averageScore: { $avg: '$score' },
        bestScore: { $max: '$score' },
      },
    },
  ]);

  const stats = {
    'stats.testCount': testAggregate?.testCount || 0,
    'stats.totalWeight': Math.round((testAggregate?.totalWeight || 0) * 100) / 100,
    'stats.submissionCount': submissionAggregate?.submissionCount || 0,
    'stats.solverCount': submissionAggregate?.solvers?.length || 0,
    'stats.averageScore': Math.round((submissionAggregate?.averageScore || 0) * 100) / 100,
    'stats.bestScore': Math.round((submissionAggregate?.bestScore || 0) * 100) / 100,
  };

  await Exercise.updateOne({ _id: exerciseId }, { $set: stats });
  return stats;
}

const list = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const sort = parseSort(req.query, SORTABLE, { order: 1, createdAt: -1 });
  const staff = isStaff(req.user?.role);

  const filter = {};
  const publishedFilter = parseBooleanFlag(req.query.published);
  if (!staff) filter.published = true;
  else if (publishedFilter !== undefined) filter.published = publishedFilter;

  const difficulty = parseEnum(req.query.difficulty, Object.values(DIFFICULTY));
  if (difficulty) filter.difficulty = difficulty;

  if (req.query.tag) filter.tags = String(req.query.tag).toLowerCase().slice(0, 40);

  if (req.query.search) {
    const pattern = new RegExp(escapeRegex(req.query.search), 'i');
    filter.$or = [{ title: pattern }, { summary: pattern }, { tags: pattern }];
  }

  const [exercises, total] = await Promise.all([
    Exercise.find(filter).sort(sort).skip(skip).limit(limit).populate('author', 'name role'),
    Exercise.countDocuments(filter),
  ]);

  const payload = exercises.map((exercise) => (staff ? exercise.toStaffJSON() : exercise.toStudentJSON()));

  if (req.user && exercises.length > 0) {
    const best = await Submission.aggregate([
      {
        $match: {
          student: new mongoose.Types.ObjectId(String(req.user._id)),
          exercise: { $in: exercises.map((exercise) => exercise._id) },
        },
      },
      {
        $group: {
          _id: '$exercise',
          bestScore: { $max: '$score' },
          attempts: { $sum: 1 },
          lastAttemptAt: { $max: '$createdAt' },
        },
      },
    ]);
    const byExercise = new Map(best.map((entry) => [String(entry._id), entry]));
    for (const item of payload) {
      const entry = byExercise.get(item.id);
      item.myProgress = entry
        ? {
          bestScore: Math.round(entry.bestScore * 100) / 100,
          attempts: entry.attempts,
          lastAttemptAt: entry.lastAttemptAt,
          solved: entry.bestScore >= 100,
        }
        : { bestScore: null, attempts: 0, lastAttemptAt: null, solved: false };
    }
  }

  return paginated(res, payload, { page, limit, total });
});

const getOne = asyncHandler(async (req, res) => {
  const staff = isStaff(req.user?.role);
  const exercise = await loadExercise(req.params.id, { user: req.user, withSolution: staff });

  const payload = staff ? exercise.toStaffJSON() : exercise.toStudentJSON();

  if (req.user) {
    const [best, attempts] = await Promise.all([
      Submission.findOne({ exercise: exercise._id, student: req.user._id })
        .sort({ score: -1, createdAt: -1 })
        .select('score verifiedScore coverage createdAt revision')
        .lean(),
      Submission.countDocuments({ exercise: exercise._id, student: req.user._id }),
    ]);
    payload.myProgress = {
      bestScore: best ? best.score : null,
      attempts,
      lastAttemptAt: best ? best.createdAt : null,
      solved: Boolean(best && best.score >= 100),
      remainingSubmissions: exercise.maxSubmissions > 0
        ? Math.max(0, exercise.maxSubmissions - attempts)
        : null,
    };
  }

  return ok(res, { exercise: payload });
});

const create = asyncHandler(async (req, res) => {
  const body = req.body;
  const slug = body.slug
    ? await Exercise.buildSlug(body.slug)
    : await Exercise.buildSlug(body.title);

  const judge = await resolveJudge(body.judge);
  const assets = await resolveAssets(body);

  const exercise = await Exercise.create({
    title: body.title,
    slug,
    summary: body.summary || '',
    description: body.description || '',
    difficulty: body.difficulty || DIFFICULTY.EASY,
    tags: body.tags || [],
    starter: body.starter || {},
    solution: body.solution || {},
    dueAt: body.dueAt ?? null,
    allowLateSubmissions: body.allowLateSubmissions ?? true,
    maxSubmissions: body.maxSubmissions ?? 0,
    scorePolicy: body.scorePolicy || 'verified-only',
    editors: body.editors || { html: true, css: true, javascript: true },
    submissionMode: body.submissionMode || 'editor',
    judge,
    ...assets,
    order: body.order ?? 0,
    author: req.user._id,
    published: false,
  });

  await storage.attach(
    [
      exercise.starterAsset,
      exercise.solutionAsset,
      ...(exercise.attachments || []),
      ...judgeAssetIds(judge),
    ],
    { exercise: exercise._id },
  );

  audit.record({
    req,
    action: AUDIT_ACTIONS.EXERCISE_CREATED,
    entityType: 'exercise',
    entityId: exercise._id,
    meta: { title: exercise.title, slug: exercise.slug, judge: judge.type },
  });

  return created(res, { exercise: exercise.toStaffJSON() });
});

const update = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user, withSolution: true });
  assertCanManage(req.user, exercise);

  const body = req.body;
  const assignable = [
    'title', 'summary', 'description', 'difficulty', 'tags', 'starter',
    'solution', 'dueAt', 'allowLateSubmissions', 'maxSubmissions',
    'scorePolicy', 'editors', 'submissionMode', 'order',
  ];
  for (const key of assignable) {
    if (body[key] !== undefined) exercise[key] = body[key];
  }
  if (body.slug !== undefined) {
    exercise.slug = await Exercise.buildSlug(body.slug, exercise._id);
  }

  const attaching = [];
  if (body.judge !== undefined) {
    exercise.judge = await resolveJudge(body.judge);
    attaching.push(...judgeAssetIds(exercise.judge));
  }

  const assets = await resolveAssets(body);
  for (const [field, value] of Object.entries(assets)) {
    exercise[field] = value;
    attaching.push(...(Array.isArray(value) ? value : [value]));
  }
  if (attaching.length > 0) await storage.attach(attaching, { exercise: exercise._id });

  await exercise.save();

  audit.record({
    req,
    action: AUDIT_ACTIONS.EXERCISE_UPDATED,
    entityType: 'exercise',
    entityId: exercise._id,
    meta: {
      fields: [...assignable, 'judge', ...Object.keys(ASSET_FIELDS), 'attachments']
        .filter((key) => body[key] !== undefined),
    },
  });

  return ok(res, { exercise: exercise.toStaffJSON() });
});

const setPublished = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user });
  assertCanManage(req.user, exercise);

  const shouldPublish = req.body.published !== false;

  if (shouldPublish) {
    const testCount = await Test.countDocuments({ exercise: exercise._id, active: true });
    if (testCount === 0) {
      throw ApiError.badRequest(
        'Add at least one active test before publishing this exercise.',
        { code: 'NO_TESTS' },
      );
    }
  }

  exercise.published = shouldPublish;
  exercise.publishedAt = shouldPublish ? (exercise.publishedAt || new Date()) : null;
  await exercise.save();
  await refreshExerciseStats(exercise._id);

  audit.record({
    req,
    action: shouldPublish ? AUDIT_ACTIONS.EXERCISE_PUBLISHED : AUDIT_ACTIONS.EXERCISE_UNPUBLISHED,
    entityType: 'exercise',
    entityId: exercise._id,
    meta: { title: exercise.title },
  });

  return ok(res, { exercise: exercise.toStaffJSON() });
});

const remove = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user });

  const isAuthor = String(exercise.author) === String(req.user._id);
  if (req.user.role !== ROLES.ADMIN && !isAuthor) {
    throw ApiError.forbidden('Only the author or an administrator can delete this exercise.', {
      code: 'NOT_EXERCISE_OWNER',
    });
  }

  const submissionCount = await Submission.countDocuments({ exercise: exercise._id });
  const force = parseBooleanFlag(req.query.force) === true;
  if (submissionCount > 0 && !(force && req.user.role === ROLES.ADMIN)) {
    throw ApiError.conflict(
      `This exercise has ${submissionCount} submission(s). An administrator must delete it with ?force=true.`,
      { code: 'EXERCISE_HAS_SUBMISSIONS', details: { submissionCount } },
    );
  }

  const Result = require('../models/Result');
  await Promise.all([
    Test.deleteMany({ exercise: exercise._id }),
    Submission.deleteMany({ exercise: exercise._id }),
    Result.deleteMany({ exercise: exercise._id }),
  ]);
  await exercise.deleteOne();

  audit.record({
    req,
    action: AUDIT_ACTIONS.EXERCISE_DELETED,
    entityType: 'exercise',
    entityId: exercise._id,
    meta: { title: exercise.title, submissionCount },
  });

  return noContent(res);
});

const validateAgainstSolution = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user, withSolution: true });
  assertCanManage(req.user, exercise);

  const solution = {
    html: req.body?.html ?? exercise.solution?.html ?? '',
    css: req.body?.css ?? exercise.solution?.css ?? '',
    javascript: req.body?.javascript ?? exercise.solution?.javascript ?? '',
  };

  if (!solution.html.trim() && !solution.css.trim() && !solution.javascript.trim()) {
    throw ApiError.badRequest(
      'This exercise has no reference solution to validate against. Add one first.',
      { code: 'NO_SOLUTION' },
    );
  }

  const tests = await Test.find({ exercise: exercise._id, active: true }).sort({ order: 1 });
  const report = grade(solution, tests, { scorePolicy: exercise.scorePolicy });

  const failing = report.results.filter((result) => !result.passed && !result.pending);
  return ok(res, {
    valid: failing.length === 0,
    score: report.score,
    verifiedScore: report.verifiedScore,
    totals: report.totals,
    failing: failing.map((result) => ({
      test: result.test,
      title: result.title,
      kind: result.kind,
      expected: result.expected,
      actual: result.actual,
    })),
    pending: report.results.filter((result) => result.pending).map((result) => ({
      test: result.test,
      title: result.title,
      note: 'runtime assertion — run it from the exercise page to verify',
    })),
    diagnostics: report.diagnostics,
  });
});

const regrade = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user });
  assertCanManage(req.user, exercise);

  const Submission = require('../models/Submission');
  const Result = require('../models/Result');

  const tests = await Test.find({ exercise: exercise._id, active: true }).sort({ order: 1 });
  if (tests.length === 0) {
    throw ApiError.unprocessable('This exercise has no active tests to grade against.', {
      code: 'NO_TESTS',
    });
  }

  const liveTestIds = new Set(tests.map((test) => String(test._id)));

  const changes = [];
  let unchanged = 0;
  let total = 0;

  const BATCH = 25;
  const cursor = Submission.find({ exercise: exercise._id }).sort({ createdAt: 1 }).cursor();

  let batched = 0;
  for await (const submission of cursor) {
    total += 1;
    const before = submission.score;

    const runtimeResults = (submission.results || [])
      .filter((result) => result.mode === 'runtime' && result.source === 'sandbox')
      .filter((result) => !result.pending)
      .filter((result) => liveTestIds.has(String(result.test)));

    const report = grade(submission.sources, tests, { scorePolicy: exercise.scorePolicy });
    const merged = runtimeResults.length > 0
      ? mergeRuntimeResults(report, runtimeResults.map((result) => ({
        test: String(result.test),
        passed: result.passed,
        actual: result.actual,
        evidence: result.evidence,
        durationMs: result.durationMs,
      })), exercise.scorePolicy)
      : report;

    submission.score = merged.score;
    submission.verifiedScore = merged.verifiedScore;
    submission.runtimeScore = merged.runtimeScore;
    submission.coverage = merged.coverage;
    submission.totals = merged.totals;
    submission.results = merged.results.map((result) => ({
      ...result,
      test: mongoose.Types.ObjectId.isValid(String(result.test)) ? result.test : null,
    }));
    submission.diagnostics = merged.diagnostics;
    submission.analysis = merged.analysis;
    submission.gradedAt = merged.gradedAt;

    await submission.save();
    await Result.replaceForSubmission(submission);

    if (Math.abs(before - submission.score) < 0.005) unchanged += 1;
    else {
      changes.push({
        submission: String(submission._id),
        student: String(submission.student),
        revision: submission.revision,
        before: Math.round(before * 100) / 100,
        after: Math.round(submission.score * 100) / 100,
      });
    }

    batched += 1;
    if (batched % BATCH === 0) {
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
    }
  }

  await refreshExerciseStats(exercise._id);

  audit.record({
    req,
    action: AUDIT_ACTIONS.EXERCISE_REGRADED,
    entityType: 'exercise',
    entityId: exercise._id,
    meta: { total, changed: changes.length },
  });

  return ok(res, {
    total,
    changed: changes.length,
    unchanged,
    changes: changes.slice(0, 100),
    truncated: changes.length > 100,
  });
});

const duplicate = asyncHandler(async (req, res) => {
  const source = await loadExercise(req.params.id, { user: req.user, withSolution: true });

  const title = String(req.body?.title || `${source.title} (copy)`).slice(0, 160);
  const slug = await Exercise.buildSlug(req.body?.slug || title);

  const copy = await Exercise.create({
    title,
    slug,
    summary: source.summary,
    description: source.description,
    difficulty: source.difficulty,
    tags: [...(source.tags || [])],
    starter: source.starter?.toObject ? source.starter.toObject() : source.starter,
    solution: source.solution?.toObject ? source.solution.toObject() : source.solution,
    dueAt: null,
    allowLateSubmissions: source.allowLateSubmissions,
    maxSubmissions: source.maxSubmissions,
    scorePolicy: source.scorePolicy,
    editors: source.editors?.toObject ? source.editors.toObject() : source.editors,
    submissionMode: source.submissionMode,
    judge: { type: source.judge?.type || 'static', config: { ...(source.judge?.config || {}) } },
    starterAsset: source.starterAsset,
    solutionAsset: source.solutionAsset,
    attachments: [...(source.attachments || [])],
    order: source.order,
    author: req.user._id,
    published: false,
  });

  const tests = await Test.find({ exercise: source._id }).sort({ order: 1 });
  for (const test of tests) {
    await Test.create({
      exercise: copy._id,
      title: test.title,
      description: test.description,
      kind: test.kind,
      config: test.config,
      weight: test.weight,
      hidden: test.hidden,
      order: test.order,
      active: test.active,
      createdBy: req.user._id,
    });
  }

  audit.record({
    req,
    action: AUDIT_ACTIONS.EXERCISE_CREATED,
    entityType: 'exercise',
    entityId: copy._id,
    meta: { title: copy.title, duplicatedFrom: String(source._id), tests: tests.length },
  });

  return created(res, { exercise: copy.toStaffJSON(), tests: tests.length });
});

function assertCanManage(user, exercise) {
  if (user.role === ROLES.ADMIN || user.role === ROLES.INSTRUCTOR) return;
  if (user.role === ROLES.TA && String(exercise.author) === String(user._id)) return;
  throw ApiError.forbidden(
    'Teaching assistants can only modify exercises they created.',
    { code: 'NOT_EXERCISE_OWNER' },
  );
}

module.exports = {
  list,
  regrade,
  duplicate,
  getOne,
  create,
  update,
  setPublished,
  remove,
  validateAgainstSolution,
  loadExercise,
  refreshExerciseStats,
  assertCanManage,
};
