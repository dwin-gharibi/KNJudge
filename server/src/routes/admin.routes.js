'use strict';

const express = require('express');
const controller = require('../controllers/admin.controller');
const settings = require('../controllers/settings.controller');
const { authenticate, requireAdmin, requirePermission } = require('../middleware/auth');
const { validate, rules } = require('../middleware/validate');
const { ROLE_VALUES, USER_STATUS } = require('../config/constants');

const router = express.Router();

router.use(authenticate, requireAdmin);

router.get('/stats', controller.stats);
router.get('/audit-logs', controller.listAuditLogs);
const localisedText = (max) => rules.object({
  shape: { fa: rules.string({ max }), en: rules.string({ max }) },
});

router.get('/settings', requirePermission('settings:read'), settings.getAll);
router.patch(
  '/settings',
  requirePermission('settings:manage'),
  validate({
    branding: rules.object({
      shape: {
        siteName: rules.string({ max: 60 }),
        tagline: localisedText(160),
        accentColour: rules.string({
          max: 24,
          pattern: /^#[0-9a-fA-F]{3,8}$/,
          patternMessage: 'must be a hex colour such as #5b6cff',
        }),
        supportEmail: rules.string({ max: 160 }),
        footerNote: rules.string({ max: 300 }),
      },
    }),
    auth: rules.object({
      shape: {
        registrationMode: rules.string({ enum: ['open', 'invite-only', 'closed'] }),
        defaultRole: rules.string({ max: 32, lowercase: true }),
        defaultLocale: rules.string({ enum: ['fa', 'en'] }),
        allowSelfEnrolment: rules.boolean(),
        sessionIdleMinutes: rules.number({ min: 0, max: 10_080, integer: true }),
      },
    }),
    grading: rules.object({
      shape: {
        defaultScorePolicy: rules.string({ enum: ['verified-only', 'combined'] }),
        defaultMaxSubmissions: rules.number({ min: 0, max: 1000, integer: true }),
        defaultAllowLate: rules.boolean(),
        latePenaltyPercentPerDay: rules.number({ min: 0, max: 100 }),
        showHiddenTestTitles: rules.boolean(),
        revealSolutionAfterPass: rules.boolean(),
      },
    }),
    judging: rules.object({
      shape: {
        enabledJudges: rules.array({ of: rules.string({ max: 40, lowercase: true }), maxItems: 24 }),
        defaultTimeoutMs: rules.number({ min: 1000, max: 900_000, integer: true }),
        maxConcurrentJobs: rules.number({ min: 1, max: 256, integer: true }),
        jobRetryLimit: rules.number({ min: 0, max: 10, integer: true }),
        workerHeartbeatTimeoutMs: rules.number({ min: 5000, max: 3_600_000, integer: true }),
        keepArtifactsDays: rules.number({ min: 0, max: 365, integer: true }),
      },
    }),
    features: rules.object({
      shape: {
        leaderboard: rules.boolean(),
        publicLanding: rules.boolean(),
        groups: rules.boolean(),
        uploads: rules.boolean(),
        gradebook: rules.boolean(),
      },
    }),
  }),
  settings.update,
);

router.get('/users', controller.listUsers);
router.post(
  '/users',
  validate({
    name: rules.string({ required: true, min: 2, max: 80 }),
    email: rules.email({ required: true }),
    password: rules.password({ required: true }),
    role: rules.string({ enum: ROLE_VALUES }),
    studentId: rules.string({ max: 30 }),
  }),
  controller.createUser,
);
router.get('/users/:id', controller.getUser);
router.patch(
  '/users/:id/role',
  validate({ role: rules.string({ required: true, enum: ROLE_VALUES }) }),
  controller.setRole,
);
router.patch(
  '/users/:id/status',
  validate({ status: rules.string({ required: true, enum: Object.values(USER_STATUS) }) }),
  controller.setStatus,
);

module.exports = router;
