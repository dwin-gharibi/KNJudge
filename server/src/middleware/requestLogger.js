'use strict';

const logger = require('../utils/logger');
const config = require('../config/env');

function requestLogger(req, res, next) {
  if (config.logging.level === 'silent') return next();

  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'http';

    logger[level](`${req.method} ${req.originalUrl} ${res.statusCode}`, {
      requestId: req.id,
      durationMs: Math.round(durationMs * 100) / 100,
      userId: req.user ? String(req.user._id) : undefined,
      role: req.user ? req.user.role : undefined,
      ip: config.isProduction ? undefined : req.ip,
      ...(req.sanitizedKeys ? { sanitizedKeys: req.sanitizedKeys } : {}),
    });
  });

  return next();
}

module.exports = requestLogger;
