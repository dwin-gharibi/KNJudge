'use strict';

const Test = require('../models/Test');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { ok, created, noContent } = require('../utils/http');
const audit = require('../services/audit.service');
const config = require('../config/env');
const { catalogue, validateConfig } = require('../services/grader/assertions');
const { loadExercise, refreshExerciseStats, assertCanManage } = require('./exercise.controller');
const { AUDIT_ACTIONS, isStaff } = require('../config/constants');

const getCatalogue = asyncHandler(async (req, res) => ok(res, { catalogue: catalogue() }));

const listForExercise = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user });
  const staff = isStaff(req.user?.role);

  const filter = { exercise: exercise._id };
  if (!staff) filter.active = true;

  const tests = await Test.find(filter).sort({ order: 1, createdAt: 1 });

  return ok(res, {
    exercise: { id: String(exercise._id), title: exercise.title, slug: exercise.slug },
    tests: tests.map((test) => (staff ? test.toStaffJSON() : test.toStudentJSON())),
    totalWeight: tests
      .filter((test) => test.active)
      .reduce((total, test) => total + test.weight, 0),
  });
});

const create = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user });
  assertCanManage(req.user, exercise);

  const existing = await Test.countDocuments({ exercise: exercise._id });
  if (existing >= config.limits.maxTestsPerExercise) {
    throw ApiError.conflict(
      `An exercise may have at most ${config.limits.maxTestsPerExercise} tests.`,
      { code: 'TOO_MANY_TESTS' },
    );
  }

  const { config: normalisedConfig } = validateConfig(req.body.kind, req.body.config);

  const test = await Test.create({
    exercise: exercise._id,
    title: req.body.title,
    description: req.body.description || '',
    kind: req.body.kind,
    config: normalisedConfig,
    weight: req.body.weight ?? 1,
    hidden: req.body.hidden ?? false,
    sample: req.body.sample ?? false,
    order: req.body.order ?? existing,
    active: req.body.active ?? true,
    createdBy: req.user._id,
  });

  await refreshExerciseStats(exercise._id);
  audit.record({
    req,
    action: AUDIT_ACTIONS.TEST_CREATED,
    entityType: 'test',
    entityId: test._id,
    meta: { exercise: String(exercise._id), kind: test.kind, title: test.title },
  });

  return created(res, { test: test.toStaffJSON() });
});

const update = asyncHandler(async (req, res) => {
  const test = await Test.findById(req.params.id);
  if (!test) throw ApiError.notFound('Test not found.', { code: 'TEST_NOT_FOUND' });

  const exercise = await loadExercise(String(test.exercise), { user: req.user });
  assertCanManage(req.user, exercise);

  if (req.body.kind !== undefined || req.body.config !== undefined) {
    const kind = req.body.kind ?? test.kind;
    const rawConfig = req.body.config ?? test.config;
    const { config: normalisedConfig } = validateConfig(kind, rawConfig);
    test.kind = kind;
    test.config = normalisedConfig;
  }

  for (const key of ['title', 'description', 'weight', 'hidden', 'sample', 'order', 'active']) {
    if (req.body[key] !== undefined) test[key] = req.body[key];
  }

  await test.save();
  await refreshExerciseStats(exercise._id);

  audit.record({
    req,
    action: AUDIT_ACTIONS.TEST_UPDATED,
    entityType: 'test',
    entityId: test._id,
    meta: { exercise: String(exercise._id), kind: test.kind },
  });

  return ok(res, { test: test.toStaffJSON() });
});

const remove = asyncHandler(async (req, res) => {
  const test = await Test.findById(req.params.id);
  if (!test) throw ApiError.notFound('Test not found.', { code: 'TEST_NOT_FOUND' });

  const exercise = await loadExercise(String(test.exercise), { user: req.user });
  assertCanManage(req.user, exercise);

  await test.deleteOne();
  await refreshExerciseStats(exercise._id);

  audit.record({
    req,
    action: AUDIT_ACTIONS.TEST_DELETED,
    entityType: 'test',
    entityId: test._id,
    meta: { exercise: String(exercise._id), title: test.title },
  });

  return noContent(res);
});

const reorder = asyncHandler(async (req, res) => {
  const exercise = await loadExercise(req.params.id, { user: req.user });
  assertCanManage(req.user, exercise);

  const order = Array.isArray(req.body.order) ? req.body.order : [];
  if (order.length === 0) {
    throw ApiError.badRequest('"order" must be a non-empty array of test ids.', { code: 'EMPTY_ORDER' });
  }

  const tests = await Test.find({ exercise: exercise._id }).select('_id');
  const known = new Set(tests.map((test) => String(test._id)));
  const unknown = order.filter((id) => !known.has(String(id)));
  if (unknown.length > 0) {
    throw ApiError.badRequest('The order list references tests that do not belong to this exercise.', {
      code: 'UNKNOWN_TEST_IDS',
      details: { unknown },
    });
  }

  await Test.bulkWrite(order.map((id, index) => ({
    updateOne: { filter: { _id: id, exercise: exercise._id }, update: { $set: { order: index } } },
  })));

  const updated = await Test.find({ exercise: exercise._id }).sort({ order: 1 });
  return ok(res, { tests: updated.map((test) => test.toStaffJSON()) });
});

const preview = asyncHandler(async (req, res) => {
  const { config: normalisedConfig } = validateConfig(req.body.kind, req.body.config);
  const { grade } = require('../services/grader');

  const report = grade(
    {
      html: req.body.html || '',
      css: req.body.css || '',
      javascript: req.body.javascript || '',
    },
    [{
      _id: 'preview',
      title: req.body.title || 'Preview',
      kind: req.body.kind,
      config: normalisedConfig,
      weight: 1,
      order: 0,
    }],
  );

  const [result] = report.results;
  return ok(res, {
    result,
    normalisedConfig,
    diagnostics: report.diagnostics,
  });
});

module.exports = {
  getCatalogue,
  listForExercise,
  create,
  update,
  remove,
  reorder,
  preview,
};
