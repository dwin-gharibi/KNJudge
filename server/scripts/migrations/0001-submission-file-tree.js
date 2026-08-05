'use strict';

const BATCH = 500;

module.exports = {
  description: 'Backfill submission.files from the legacy html/css/javascript triple',

  async up({ db, logger }) {
    const submissions = db.collection('submissions');
    const cursor = submissions
      .find({ $or: [{ files: { $exists: false } }, { files: { $size: 0 } }] })
      .project({ _id: 1, sources: 1 });

    let operations = [];
    let migrated = 0;

    const flush = async () => {
      if (operations.length === 0) return;
      await submissions.bulkWrite(operations, { ordered: false });
      migrated += operations.length;
      operations = [];
    };

    for await (const submission of cursor) {
      const sources = submission.sources || {};
      const files = [
        { path: 'index.html', content: sources.html || '' },
        { path: 'styles.css', content: sources.css || '' },
        { path: 'app.js', content: sources.javascript || '' },
      ].filter((file) => file.content.trim() !== '');

      if (files.length === 0) continue;

      operations.push({
        updateOne: { filter: { _id: submission._id }, update: { $set: { files } } },
      });

      if (operations.length >= BATCH) await flush();
    }

    await flush();

    logger.info('Backfilled submission file trees', { migrated });
    return { migrated };
  },

  async down({ db, logger }) {
    const outcome = await db.collection('submissions').updateMany({}, { $unset: { files: '' } });
    logger.info('Removed submission file trees', { modified: outcome.modifiedCount });
    return { modified: outcome.modifiedCount };
  },
};
