'use strict';

const express = require('express');
const packageJson = require('../../../package.json');
const db = require('../config/db');
const { ok } = require('../utils/http');
const config = require('../config/env');
const { generalLimiter } = require('../middleware/rateLimit');
const { catalogue } = require('../services/grader/assertions');
const { catalogue: judgeCatalogue } = require('../services/judge/registry');

const router = express.Router();

router.use(generalLimiter);

router.get('/health', (req, res) => {
  const connected = db.isConnected();
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  res.status(connected ? 200 : 503).json({
    ok: connected,
    data: {
      status: connected ? 'healthy' : 'degraded',
      version: packageJson.version,
      uptimeSeconds: Math.round(process.uptime()),
      database: states[db.readyState()] || 'unknown',
      timestamp: new Date().toISOString(),
    },
  });
});

router.get('/health/live', (req, res) => {
  res.status(200).json({
    ok: true,
    data: { status: 'alive', uptimeSeconds: Math.round(process.uptime()) },
  });
});

router.get('/meta', async (req, res, next) => {
  try {
    const instance = await require('../services/settings.service').getSettings();
    const { publicSubset } = require('../controllers/settings.controller');
    return ok(res, {
      name: instance.branding?.siteName || 'KNJudge',
      version: packageJson.version,
      assertionKinds: catalogue().map(({ kind, mode, group, label }) => ({ kind, mode, group, label })),
      judges: judgeCatalogue().map(({ key, where, executesStudentCode, verified, label, description, fields }) => ({
        key, where, executesStudentCode, verified, label, description, fields,
      })),
      settings: publicSubset(instance),
      limits: {
        maxSourceChars: config.limits.maxSourceChars,
        maxTotalSourceChars: config.limits.maxTotalSourceChars,
        maxUploadBytes: config.limits.maxUploadBytes,
      },
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/settings', require('../controllers/settings.controller').getPublic);

router.use('/auth', require('./auth.routes'));
router.use('/exercises', require('./exercise.routes'));
router.use('/tests', require('./test.routes'));
router.use('/submissions', require('./submission.routes'));
router.use('/assets', require('./asset.routes'));
router.use('/judge', require('./judge.routes'));
router.use('/', require('./rbac.routes'));
router.use('/reports', require('./report.routes'));
router.use('/admin', require('./admin.routes'));

module.exports = router;
