'use strict';

process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_ENABLED = process.env.RATE_LIMIT_ENABLED || 'false';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET
  || 'test-access-secret-that-is-definitely-long-enough-000';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET
  || 'test-refresh-secret-that-is-definitely-long-enough-00';
process.env.BCRYPT_ROUNDS = process.env.BCRYPT_ROUNDS || '4';

const mongoose = require('mongoose');

let memoryServer = null;
let connected = false;

async function start() {
  if (connected) return mongoose.connection;

  let uri = process.env.MONGODB_URI_TEST || '';

  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create({
      binary: { version: process.env.MONGOMS_VERSION || '7.0.14' },
      instance: { dbName: 'knjudge-test' },
    });
    uri = memoryServer.getUri();
  }

  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri, { autoIndex: true, serverSelectionTimeoutMS: 30_000 });
  connected = true;
  return mongoose.connection;
}

async function stop() {
  if (!connected) return;
  await mongoose.connection.dropDatabase().catch(() => {});
  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop();
  connected = false;
  memoryServer = null;
}

async function clear() {
  if (!connected) return;
  const { collections } = mongoose.connection;
  await Promise.all(
    Object.values(collections).map((collection) => collection.deleteMany({})),
  );
}

module.exports = { start, stop, clear, mongoose };
