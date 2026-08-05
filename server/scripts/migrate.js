'use strict';

process.env.ENV_FILE = process.env.ENV_FILE || '.env';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const db = require('../src/config/db');
const logger = require('../src/utils/logger');

const DIRECTORY = path.join(__dirname, 'migrations');
const LOCK_TTL_MS = 5 * 60_000;

const DOWN = process.argv.includes('--down');
const STATUS = process.argv.includes('--status');

function collection(name) {
  return db.mongoose.connection.db.collection(name);
}

function available() {
  if (!fs.existsSync(DIRECTORY)) return [];
  return fs.readdirSync(DIRECTORY)
    .filter((file) => file.endsWith('.js'))
    .sort()
    .map((file) => {
      const migration = require(path.join(DIRECTORY, file));
      return {
        id: file.replace(/\.js$/, ''),
        description: migration.description || '',
        up: migration.up,
        down: migration.down,
      };
    });
}

async function applied() {
  const rows = await collection('migrations').find({}).sort({ id: 1 }).toArray();
  return new Map(rows.map((row) => [row.id, row]));
}

async function acquireLock() {
  const locks = collection('migration_lock');
  const owner = `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date();

  await locks.deleteMany({ expiresAt: { $lt: now } });

  try {
    await locks.insertOne({
      _id: 'runner',
      owner,
      acquiredAt: now,
      expiresAt: new Date(now.getTime() + LOCK_TTL_MS),
    });
    return { owner, release: () => locks.deleteOne({ _id: 'runner', owner }) };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const holder = await locks.findOne({ _id: 'runner' });
    return { owner: null, holder };
  }
}

async function main() {
  await db.connect();

  const migrations = available();
  const done = await applied();

  if (STATUS) {
    process.stdout.write('\n  Migrations\n');
    process.stdout.write(`  ${'─'.repeat(72)}\n`);
    for (const migration of migrations) {
      const record = done.get(migration.id);
      const mark = record ? `applied ${record.appliedAt.toISOString().slice(0, 19)}Z` : 'pending';
      process.stdout.write(`  ${mark.padEnd(32)} ${migration.id}\n`);
      if (migration.description) process.stdout.write(`  ${' '.repeat(32)} ${migration.description}\n`);
    }
    if (migrations.length === 0) process.stdout.write('  (none)\n');
    process.stdout.write('\n');
    await db.disconnect();
    return;
  }

  const lock = await acquireLock();
  if (!lock.owner) {
    logger.warn('Another process is running migrations; standing down', {
      holder: lock.holder?.owner, since: lock.holder?.acquiredAt,
    });
    await db.disconnect();
    return;
  }

  try {
    if (DOWN) {
      const last = [...done.values()].sort((a, b) => (a.appliedAt < b.appliedAt ? 1 : -1))[0];
      if (!last) {
        logger.info('Nothing to roll back.');
        return;
      }

      const migration = migrations.find((entry) => entry.id === last.id);
      if (!migration?.down) {
        logger.error(`"${last.id}" has no down(); roll it back by hand or write one.`);
        process.exitCode = 1;
        return;
      }

      logger.info(`Rolling back ${migration.id}`);
      await migration.down({ db: db.mongoose.connection.db, mongoose: db.mongoose, logger });
      await collection('migrations').deleteOne({ id: migration.id });
      logger.info(`Rolled back ${migration.id}`);
      return;
    }

    const pending = migrations.filter((migration) => !done.has(migration.id));
    if (pending.length === 0) {
      logger.info('Database is up to date.', { applied: done.size });
      return;
    }

    for (const migration of pending) {
      const started = Date.now();
      logger.info(`Applying ${migration.id}`, { description: migration.description });

      const outcome = await migration.up({
        db: db.mongoose.connection.db,
        mongoose: db.mongoose,
        logger,
      });

      await collection('migrations').insertOne({
        id: migration.id,
        description: migration.description,
        appliedAt: new Date(),
        durationMs: Date.now() - started,
        result: outcome ?? null,
      });

      logger.info(`Applied ${migration.id}`, { durationMs: Date.now() - started, result: outcome ?? null });
    }

    logger.info('Migrations complete.', { applied: pending.length });
  } finally {
    if (lock.owner) await lock.release();
    await db.disconnect();
  }
}

main().catch(async (error) => {
  logger.error('Migration failed', { message: error.message, stack: error.stack });
  await db.disconnect().catch(() => {});
  process.exitCode = 1;
});
