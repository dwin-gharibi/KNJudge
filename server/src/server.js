'use strict';

const http = require('node:http');
const createApp = require('./app');
const config = require('./config/env');
const db = require('./config/db');
const audit = require('./services/audit.service');
const logger = require('./utils/logger');

async function start() {
  config.assertSecretsPresent();

  try {
    await db.connect();
  } catch (error) {
    logger.error('Could not connect to MongoDB — the server will not start.', {
      uri: config.db.uri.replace(/\/\/[^@]*@/, '//***@'),
      message: error.message,
    });
    process.exitCode = 1;
    return;
  }

  const app = createApp();
  const server = http.createServer(app);

  server.listen(config.server.port, config.server.host, () => {
    logger.info('KNJudge is listening', {
      url: `http://${config.server.host === '0.0.0.0' ? 'localhost' : config.server.host}:${config.server.port}`,
      environment: config.env,
      pid: process.pid,
    });
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      logger.error(`Port ${config.server.port} is already in use.`, { port: config.server.port });
    } else {
      logger.error('HTTP server error', { message: error.message });
    }
    process.exitCode = 1;
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal} — shutting down gracefully.`);

    const forceExit = setTimeout(() => {
      logger.warn('Graceful shutdown timed out — forcing exit.');
      process.exit(1);
    }, config.server.shutdownTimeoutMs);
    if (typeof forceExit.unref === 'function') forceExit.unref();

    server.close(async () => {
      try {
        await audit.flush();
      } catch (error) {
        logger.warn('Error while flushing the audit log', { message: error.message });
      }
      try {
        await db.disconnect();
      } catch (error) {
        logger.warn('Error while closing the database connection', { message: error.message });
      }
      clearTimeout(forceExit);
      logger.info('Shutdown complete.');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled promise rejection', {
      message: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });

  process.on('uncaughtException', (error) => {
    logger.error('Uncaught exception — shutting down', { message: error.message, stack: error.stack });
    shutdown('uncaughtException');
  });

  return server;
}

if (require.main === module) {
  start();
}

module.exports = { start, createApp };
