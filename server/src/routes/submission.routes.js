'use strict';

const express = require('express');
const controller = require('../controllers/submission.controller');
const { authenticate, requireStaff, requireAdmin } = require('../middleware/auth');
const { validate, rules } = require('../middleware/validate');
const { submitLimiter } = require('../middleware/rateLimit');

const router = express.Router();

const feedbackSchema = {
  body: rules.string({ max: 5000, trim: false }),
  scoreOverride: rules.number({ min: 0, max: 100 }),
};

const runTestsSchema = {
  observations: rules.array({
    maxItems: 100,
    of: (value, field) => {
      if (!value || typeof value !== 'object') {
        throw new (require('../middleware/validate').FieldError)(field, 'must be an object');
      }
      return {
        test: String(value.test || '').slice(0, 40),
        observed: value.observed && typeof value.observed === 'object' ? value.observed : {},
        errors: Array.isArray(value.errors) ? value.errors.slice(0, 20).map(String) : [],
        log: Array.isArray(value.log) ? value.log.slice(0, 20).map(String) : [],
        error: value.error ? String(value.error).slice(0, 300) : null,
        durationMs: Number(value.durationMs) || 0,
      };
    },
  }),
};

router.get('/me', authenticate, controller.listMine);
router.get('/:id', authenticate, controller.getOne);
router.get('/:id/compare', authenticate, controller.compare);

router.post(
  '/:id/run-tests',
  authenticate,
  submitLimiter,
  validate(runTestsSchema),
  controller.runTests,
);

router.patch(
  '/:id/feedback',
  authenticate,
  requireStaff,
  validate(feedbackSchema),
  controller.setFeedback,
);

router.delete('/:id', authenticate, requireAdmin, controller.remove);

module.exports = router;
