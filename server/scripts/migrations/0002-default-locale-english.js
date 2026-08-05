'use strict';

module.exports = {
  description: 'Switch never-signed-in accounts from the old fa default to en',

  async up({ db, logger }) {
    const outcome = await db.collection('users').updateMany(
      { locale: 'fa', $or: [{ lastLoginAt: null }, { lastLoginAt: { $exists: false } }] },
      { $set: { locale: 'en' } },
    );

    logger.info('Default locale moved to English', { modified: outcome.modifiedCount });
    return { modified: outcome.modifiedCount };
  },

  async down({ db, logger }) {
    const outcome = await db.collection('users').updateMany(
      { locale: 'en', $or: [{ lastLoginAt: null }, { lastLoginAt: { $exists: false } }] },
      { $set: { locale: 'fa' } },
    );

    logger.info('Default locale restored to Persian', { modified: outcome.modifiedCount });
    return { modified: outcome.modifiedCount };
  },
};
