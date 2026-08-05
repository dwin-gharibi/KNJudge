'use strict';

const config = require('../../config/env');
const logger = require('../../utils/logger');
const JudgeJob = require('../../models/JudgeJob');
const { RedisClient } = require('../../lib/redis/client');

const STREAM_KEY = 'knjudge:jobs';
const GROUP = 'judges';

const mongoDriver = {
  name: 'mongo',
  pushBased: false,

  async start() {},
  async stop() {},

  async publish() {
    return { published: true, driver: 'mongo' };
  },

  async claim({ workerId, judges, leaseMs }) {
    return JudgeJob.claimNext({ workerId, judges, leaseMs });
  },

  async ack() {},
  async nack() {},

  async health() {
    return { driver: 'mongo', ok: true, pushBased: false };
  },
};

class RedisStreamsDriver {
  constructor(url) {
    this.name = 'redis';
    this.pushBased = true;
    this.url = url;
    this.producer = null;
    this.consumer = null;
    this.groupReady = false;
  }

  async start() {
    this.producer = new RedisClient(this.url);
    this.consumer = new RedisClient(this.url);
    await Promise.all([this.producer.connect(), this.consumer.connect()]);
    await this.ensureGroup();
    logger.info('Judge dispatch using Redis Streams', { stream: STREAM_KEY, group: GROUP });
  }

  async stop() {
    await Promise.all([
      this.producer?.quit().catch(() => {}),
      this.consumer?.quit().catch(() => {}),
    ]);
    this.producer = null;
    this.consumer = null;
    this.groupReady = false;
  }

  async ensureGroup() {
    if (this.groupReady) return;
    try {
      await this.producer.command(['XGROUP', 'CREATE', STREAM_KEY, GROUP, '$', 'MKSTREAM']);
    } catch (error) {
      if (!/BUSYGROUP/.test(error.message)) throw error;
    }
    this.groupReady = true;
  }

  async publish(job) {
    await this.ensureGroup();
    const id = await this.producer.command([
      'XADD', STREAM_KEY, '*',
      'job', String(job._id),
      'judge', String(job.judge),
      'priority', String(job.priority || 0),
    ]);
    return { published: true, driver: 'redis', streamId: id };
  }

  async claim({ workerId, judges, leaseMs, blockMs = 5_000 }) {
    await this.ensureGroup();

    const reclaimed = await this.autoClaim(workerId);
    if (reclaimed) {
      const job = await this.resolve(reclaimed, { workerId, judges, leaseMs });
      if (job) return job;
    }

    const reply = await this.consumer.command([
      'XREADGROUP', 'GROUP', GROUP, workerId,
      'COUNT', '1',
      'BLOCK', String(blockMs),
      'STREAMS', STREAM_KEY, '>',
    ]);

    if (!reply) return null;

    const entries = reply[0]?.[1] || [];
    if (entries.length === 0) return null;

    const [streamId, fields] = entries[0];
    return this.resolve({ streamId, fields }, { workerId, judges, leaseMs });
  }

  async autoClaim(workerId) {
    try {
      const reply = await this.consumer.command([
        'XAUTOCLAIM', STREAM_KEY, GROUP, workerId,
        String(10 * 60_000),
        '0-0', 'COUNT', '1',
      ]);
      const entries = reply?.[1] || [];
      if (entries.length === 0) return null;
      const [streamId, fields] = entries[0];
      return { streamId, fields };
    } catch (error) {
      if (/unknown command/i.test(error.message)) return null;
      throw error;
    }
  }

  async resolve({ streamId, fields }, { workerId, judges }) {
    const entry = fieldsToObject(fields);

    if (!judges.includes(entry.judge)) {
      await this.consumer.command(['XCLAIM', STREAM_KEY, GROUP, '', '0', streamId, 'JUSTID'])
        .catch(() => {});
      return null;
    }

    const job = await JudgeJob.findOneAndUpdate(
      { _id: entry.job, status: JudgeJob.JOB_STATUS.QUEUED },
      {
        $set: {
          status: JudgeJob.JOB_STATUS.CLAIMED,
          claimedBy: workerId,
          claimedAt: new Date(),
          heartbeatAt: new Date(),
          dispatchId: streamId,
        },
        $inc: { attempts: 1, fence: 1 },
      },
      { new: true },
    );

    if (!job) {
      await this.ack({ dispatchId: streamId });
      return null;
    }

    return job;
  }

  async ack(job) {
    const streamId = job?.dispatchId;
    if (!streamId) return;
    await this.producer.command(['XACK', STREAM_KEY, GROUP, streamId]).catch((error) => {
      logger.warn('Could not acknowledge a stream entry', { streamId, error: error.message });
    });
  }

  async nack(job) {
    if (!job?.dispatchId) return;
    await this.ack(job);
    await this.publish(job);
  }

  async health() {
    try {
      const info = await this.producer.command(['XINFO', 'GROUPS', STREAM_KEY]);
      const group = (info || []).map(fieldsToObject).find((entry) => entry.name === GROUP);
      return {
        driver: 'redis',
        ok: true,
        pushBased: true,
        consumers: Number(group?.consumers) || 0,
        pending: Number(group?.pending) || 0,
        lag: Number(group?.lag) || 0,
      };
    } catch (error) {
      return { driver: 'redis', ok: false, pushBased: true, error: error.message };
    }
  }
}

function fieldsToObject(fields) {
  const object = {};
  const list = Array.isArray(fields) ? fields : [];
  for (let index = 0; index < list.length - 1; index += 2) {
    object[String(list[index])] = list[index + 1];
  }
  return object;
}

let active = null;
let starting = null;

async function getDispatch() {
  if (active) return active;
  if (starting) return starting;

  starting = (async () => {
    const url = config.judge.brokerUrl;
    if (!url) {
      active = mongoDriver;
      starting = null;
      return active;
    }

    const driver = new RedisStreamsDriver(url);
    try {
      await driver.start();
      active = driver;
    } catch (error) {
      logger.error('Could not reach the job broker; falling back to database polling', {
        error: error.message,
      });
      await driver.stop().catch(() => {});
      active = mongoDriver;
    }
    starting = null;
    return active;
  })();

  return starting;
}

async function resetDispatch() {
  if (active && active !== mongoDriver) await active.stop().catch(() => {});
  active = null;
  starting = null;
}

module.exports = {
  getDispatch,
  resetDispatch,
  mongoDriver,
  RedisStreamsDriver,
  fieldsToObject,
  STREAM_KEY,
  GROUP,
};
