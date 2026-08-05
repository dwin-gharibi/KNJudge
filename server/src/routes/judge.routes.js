'use strict';

const express = require('express');
const controller = require('../controllers/judge.controller');
const { authenticate, requirePermission } = require('../middleware/auth');

const router = express.Router();

const fleet = express.Router();
fleet.use(controller.authenticateWorker);
fleet.post('/register', controller.register);
fleet.post('/deregister', controller.deregister);
fleet.post('/claim', controller.claim);
fleet.get('/jobs/:id/asset/:kind', controller.fetchJobAsset);
fleet.post('/jobs/:id/heartbeat', controller.heartbeat);
fleet.post('/jobs/:id/result', controller.submitResult);
fleet.post('/reap', controller.reap);

router.use('/workers', fleet);

router.get('/status', authenticate, requirePermission('judge:read'), controller.status);
router.get('/jobs', authenticate, requirePermission('judge:read'), controller.listJobs);
router.get('/jobs/:id', authenticate, requirePermission('judge:read'), controller.getJob);
router.post('/jobs/:id/retry', authenticate, requirePermission('judge:manage'), controller.retryJob);
router.post('/reap', authenticate, requirePermission('judge:manage'), controller.reap);

module.exports = router;
