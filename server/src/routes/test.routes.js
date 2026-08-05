'use strict';

const express = require('express');
const controller = require('../controllers/test.controller');
const { authenticate, requireStaff } = require('../middleware/auth');
const { validate, rules } = require('../middleware/validate');

const router = express.Router();

const patchSchema = {
  title: rules.string({ min: 2, max: 160 }),
  description: rules.string({ max: 1000 }),
  kind: rules.string({ max: 60 }),
  config: rules.any(),
  weight: rules.number({ min: 0.1, max: 100 }),
  hidden: rules.boolean(),
  sample: rules.boolean(),
  order: rules.number({ min: 0, max: 1000, integer: true }),
  active: rules.boolean(),
};

const previewSchema = {
  kind: rules.string({ required: true, max: 60 }),
  config: rules.any({ default: {} }),
  title: rules.string({ max: 160 }),
  html: rules.string({ max: 60_000, trim: false }),
  css: rules.string({ max: 60_000, trim: false }),
  javascript: rules.string({ max: 60_000, trim: false }),
};

router.get('/catalogue', controller.getCatalogue);

router.post('/preview', authenticate, requireStaff, validate(previewSchema), controller.preview);
router.patch('/:id', authenticate, requireStaff, validate(patchSchema), controller.update);
router.delete('/:id', authenticate, requireStaff, controller.remove);

module.exports = router;
