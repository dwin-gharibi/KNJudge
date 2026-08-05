'use strict';

const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const config = require('./config/env');
const apiRoutes = require('./routes');
const compress = require('./middleware/compress');
const { errorHandler, notFound } = require('./middleware/errorHandler');
const { securityHeaders, sandboxHeaders, requestId, cors } = require('./middleware/security');
const { sanitizeRequest } = require('./middleware/sanitize');
const requestLogger = require('./middleware/requestLogger');

function createApp() {
  const app = express();

  app.set('trust proxy', config.server.trustProxy);
  app.set('x-powered-by', false);
  app.set('etag', 'strong');

  app.use(requestId);
  app.use(securityHeaders);
  app.use(cors);
  app.use(requestLogger);

  app.use(express.json({ limit: config.server.bodyLimit }));
  app.use(express.urlencoded({ extended: false, limit: config.server.bodyLimit }));
  app.use(cookieParser());

  app.use(sanitizeRequest);

  app.use(compress);

  app.use('/api', apiRoutes);

  app.get('/sandbox/runner.html', sandboxHeaders, (req, res) => {
    res.sendFile(path.join(config.clientDir, 'sandbox', 'runner.html'));
  });

  app.use(express.static(config.clientDir, {
    index: 'index.html',
    maxAge: config.isProduction ? '7d' : 0,
    etag: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  }));

  app.get(/^\/(?!api\/).*/, (req, res, next) => {
    if (path.extname(req.path)) return next();
    return res.sendFile(path.join(config.clientDir, 'index.html'));
  });

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = createApp;
