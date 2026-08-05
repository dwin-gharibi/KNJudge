'use strict';

const mongoose = require('mongoose');
const config = require('./env');
const logger = require('../utils/logger');

mongoose.set('strictQuery', true);
mongoose.set('sanitizeFilter', true);

let connectionPromise = null;

async function connect(uri = config.db.uri) {
  if (connectionPromise) return connectionPromise;

  connectionPromise = mongoose
    .connect(uri, {
      autoIndex: config.db.autoIndex,
      serverSelectionTimeoutMS: config.db.serverSelectionTimeoutMS,
      maxPoolSize: config.db.maxPoolSize,
    })
    .then(async (connection) => {
      logger.info('MongoDB connected', {
        host: connection.connection.host,
        database: connection.connection.name,
      });

      try {
        const Role = require('../models/Role');
        const createdRoles = await Role.ensureDefaults();
        if (createdRoles.length > 0) {
          logger.info('Seeded default roles', { roles: createdRoles });
        }
        require('../services/rbac.service').invalidate();
      } catch (error) {
        logger.error('Could not seed default roles', { error: error.message });
      }

      return connection;
    })
    .catch((error) => {
      connectionPromise = null;
      throw error;
    });

  return connectionPromise;
}

async function disconnect() {
  connectionPromise = null;
  try {
    require('../services/storage.service').resetBucket();
  } catch {
  }
  if (mongoose.connection.readyState === 0) return;
  await mongoose.disconnect();
  logger.info('MongoDB disconnected');
}

function readyState() {
  return mongoose.connection.readyState;
}

function isConnected() {
  return mongoose.connection.readyState === 1;
}

mongoose.connection.on('error', (error) => {
  logger.error('MongoDB connection error', { message: error.message });
});

mongoose.connection.on('disconnected', () => {
  if (!config.isTest) logger.warn('MongoDB connection lost');
});

module.exports = { connect, disconnect, readyState, isConnected, mongoose };
