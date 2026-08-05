'use strict';

const STALE_AFTER_MS = 10 * 60_000;

module.exports = {
  description: 'Clamp negative worker job counters and retire stale worker rows',

  async up({ db, logger }) {
    const workers = db.collection('workers');

    const clamped = await workers.updateMany(
      { currentJobs: { $lt: 0 } },
      { $set: { currentJobs: 0 } },
    );

    const retired = await workers.updateMany(
      {
        lastSeenAt: { $lt: new Date(Date.now() - STALE_AFTER_MS) },
        status: { $ne: 'offline' },
      },
      { $set: { status: 'offline', currentJobs: 0 } },
    );

    logger.info('Worker counters repaired', {
      clamped: clamped.modifiedCount,
      retired: retired.modifiedCount,
    });
    return { clamped: clamped.modifiedCount, retired: retired.modifiedCount };
  },

  async down({ logger }) {
    logger.info('0003 is a data repair; there is nothing to roll back.');
    return { noop: true };
  },
};
