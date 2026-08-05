'use strict';

const express = require('express');
const controller = require('../controllers/asset.controller');
const { authenticate } = require('../middleware/auth');
const { uploadLimiter } = require('../middleware/rateLimit');
const { multipart } = require('../lib/http/multipart');
const config = require('../config/env');

const router = express.Router();

router.post(
  '/',
  authenticate,
  uploadLimiter,
  multipart({
    maxFileSize: config.limits.maxUploadBytes,
    maxTotalSize: config.limits.maxUploadBytes + 256 * 1024,
    maxFiles: 1,
    maxFields: 8,
  }),
  controller.upload,
);

router.get('/:id', authenticate, controller.getOne);
router.get('/:id/entries', authenticate, controller.listEntries);
router.get('/:id/download', authenticate, controller.download);
router.get('/:id/file/*', authenticate, controller.readEntry);
router.delete('/:id', authenticate, controller.remove);

module.exports = router;
