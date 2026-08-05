'use strict';

const express = require('express');
const exercises = require('../controllers/exercise.controller');
const tests = require('../controllers/test.controller');
const submissions = require('../controllers/submission.controller');
const { authenticate, optionalAuthenticate, requireStaff } = require('../middleware/auth');
const { validate, rules } = require('../middleware/validate');
const { submitLimiter } = require('../middleware/rateLimit');
const { DIFFICULTY, ROLES } = require('../config/constants');
const { SCORE_POLICIES } = require('../services/grader');

const router = express.Router();

const sourceRule = rules.object({
  shape: {
    html: rules.string({ max: 60_000, trim: false }),
    css: rules.string({ max: 60_000, trim: false }),
    javascript: rules.string({ max: 60_000, trim: false }),
  },
});

const exerciseSchema = {
  title: rules.string({ required: true, min: 3, max: 160 }),
  slug: rules.string({ max: 180 }),
  summary: rules.string({ max: 300 }),
  description: rules.string({ max: 20_000, trim: false }),
  difficulty: rules.string({ enum: Object.values(DIFFICULTY) }),
  tags: rules.array({ of: rules.string({ max: 40, lowercase: true }), maxItems: 12 }),
  starter: sourceRule,
  solution: sourceRule,
  dueAt: rules.date(),
  allowLateSubmissions: rules.boolean(),
  maxSubmissions: rules.number({ min: 0, max: 200, integer: true }),
  scorePolicy: rules.string({ enum: Object.values(SCORE_POLICIES) }),
  editors: rules.object({
    shape: { html: rules.boolean(), css: rules.boolean(), javascript: rules.boolean() },
  }),
  submissionMode: rules.string({ enum: ['editor', 'upload', 'both'] }),

  judge: rules.object({
    shape: { type: rules.string({ max: 40, lowercase: true }), config: rules.any({ default: {} }) },
  }),

  starterAsset: rules.objectId({ allowNull: true }),
  solutionAsset: rules.objectId({ allowNull: true }),
  attachments: rules.array({ of: rules.objectId({ required: true }), maxItems: 12 }),

  order: rules.number({ min: -10_000, max: 10_000, integer: true }),
};

const exercisePatchSchema = { ...exerciseSchema, title: rules.string({ min: 3, max: 160 }) };

const submissionSchema = {
  html: rules.string({ max: 60_000, trim: false }),
  css: rules.string({ max: 60_000, trim: false }),
  javascript: rules.string({ max: 60_000, trim: false }),
  archive: rules.objectId(),
  timeSpentMs: rules.number({ min: 0, max: 86_400_000 }),
};

const testSchema = {
  title: rules.string({ required: true, min: 2, max: 160 }),
  description: rules.string({ max: 1000 }),
  kind: rules.string({ required: true, max: 60 }),
  config: rules.any({ default: {} }),
  weight: rules.number({ min: 0.1, max: 100 }),
  hidden: rules.boolean(),
  sample: rules.boolean(),
  order: rules.number({ min: 0, max: 1000, integer: true }),
  active: rules.boolean(),
};

router.get('/', optionalAuthenticate, exercises.list);
router.post('/', authenticate, requireStaff, validate(exerciseSchema), exercises.create);

router.get('/:id', optionalAuthenticate, exercises.getOne);
router.patch('/:id', authenticate, requireStaff, validate(exercisePatchSchema), exercises.update);
router.patch(
  '/:id/publish',
  authenticate,
  requireStaff,
  validate({ published: rules.boolean({ default: true }) }),
  exercises.setPublished,
);
router.delete('/:id', authenticate, requireStaff, exercises.remove);
router.post('/:id/validate', authenticate, requireStaff, exercises.validateAgainstSolution);

router.post('/:id/regrade', authenticate, requireStaff, exercises.regrade);

router.post(
  '/:id/duplicate',
  authenticate,
  requireStaff,
  validate({ title: rules.string({ max: 160 }), slug: rules.string({ max: 180 }) }),
  exercises.duplicate,
);

router.get('/:id/tests', optionalAuthenticate, tests.listForExercise);
router.post('/:id/tests', authenticate, requireStaff, validate(testSchema), tests.create);
router.patch(
  '/:id/tests/reorder',
  authenticate,
  requireStaff,
  validate({ order: rules.array({ required: true, of: rules.objectId({ required: true }), maxItems: 100 }) }),
  tests.reorder,
);

router.post(
  '/:id/submissions',
  authenticate,
  submitLimiter,
  validate(submissionSchema),
  submissions.create,
);
router.post(
  '/:id/dry-run',
  authenticate,
  submitLimiter,
  validate(submissionSchema),
  submissions.dryRun,
);
router.get(
  '/:id/submissions',
  authenticate,
  requireStaff,
  submissions.listForExercise,
);

module.exports = router;
module.exports.ROLES = ROLES;
