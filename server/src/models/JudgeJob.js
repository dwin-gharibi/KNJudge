'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const JOB_STATUS = Object.freeze({
  QUEUED: 'queued',
  CLAIMED: 'claimed',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

const judgeJobSchema = new Schema(
  {
    submission: { type: Schema.Types.ObjectId, ref: 'Submission', required: true, index: true },
    exercise: { type: Schema.Types.ObjectId, ref: 'Exercise', required: true, index: true },
    student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    judge: { type: String, required: true, index: true, maxlength: 40 },

    payload: {
      sources: {
        html: { type: String, default: '' },
        css: { type: String, default: '' },
        javascript: { type: String, default: '' },
      },
      submissionAsset: { type: Schema.Types.ObjectId, ref: 'Asset', default: null },
      judgeAsset: { type: Schema.Types.ObjectId, ref: 'Asset', default: null },
      config: { type: Schema.Types.Mixed, default: {} },
      tests: {
        type: [{
          _id: false,
          test: { type: Schema.Types.ObjectId, ref: 'Test' },
          title: String,
          kind: String,
          weight: Number,
          sample: { type: Boolean, default: false },
          config: Schema.Types.Mixed,
        }],
        default: [],
      },
    },

    status: {
      type: String,
      enum: Object.values(JOB_STATUS),
      default: JOB_STATUS.QUEUED,
      index: true,
    },

    priority: { type: Number, default: 0, index: true },

    claimedBy: { type: String, default: null, index: true },
    claimedAt: { type: Date, default: null },
    fence: { type: Number, default: 0 },

    dispatchId: { type: String, default: null },

    heartbeatAt: { type: Date, default: null, index: true },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },

    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    timeoutMs: { type: Number, default: 60_000 },
    result: {
      results: { type: [Schema.Types.Mixed], default: [] },
      stdout: { type: String, default: '', maxlength: 60_000 },
      stderr: { type: String, default: '', maxlength: 60_000 },
      exitCode: { type: Number, default: null },
      durationMs: { type: Number, default: 0 },
    },

    error: { type: String, default: '', maxlength: 2000 },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 14 * 86400_000), index: true },
  },
  { timestamps: true },
);

judgeJobSchema.index({ status: 1, judge: 1, priority: -1, createdAt: 1 });
judgeJobSchema.index({ status: 1, heartbeatAt: 1 });
judgeJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'judgejob_ttl' });

judgeJobSchema.methods.toJSON = function toJSON() {
  return {
    id: String(this._id),
    submission: String(this.submission),
    exercise: String(this.exercise),
    judge: this.judge,
    status: this.status,
    attempts: this.attempts,
    maxAttempts: this.maxAttempts,
    claimedBy: this.claimedBy,
    claimedAt: this.claimedAt,
    startedAt: this.startedAt,
    finishedAt: this.finishedAt,
    durationMs: this.result?.durationMs || 0,
    error: this.error || null,
    createdAt: this.createdAt,
  };
};

judgeJobSchema.statics.claimNext = async function claimNext({ workerId, judges, leaseMs = 120_000 }) {
  const now = new Date();
  return this.findOneAndUpdate(
    {
      status: JOB_STATUS.QUEUED,
      judge: mongoose.trusted({ $in: judges }),
    },
    {
      $set: {
        status: JOB_STATUS.CLAIMED,
        claimedBy: workerId,
        claimedAt: now,
        heartbeatAt: now,
        leaseExpiresAt: new Date(now.getTime() + leaseMs),
      },
      $inc: { attempts: 1, fence: 1 },
    },
    {
      new: true,
      sort: { priority: -1, createdAt: 1 },
    },
  );
};

judgeJobSchema.statics.reapStale = async function reapStale({ heartbeatTimeoutMs = 120_000 } = {}) {
  const cutoff = new Date(Date.now() - heartbeatTimeoutMs);
  const stale = await this.find({
    status: mongoose.trusted({ $in: [JOB_STATUS.CLAIMED, JOB_STATUS.RUNNING] }),
    heartbeatAt: mongoose.trusted({ $lt: cutoff }),
  }).limit(100);

  let requeued = 0;
  let failed = 0;

  for (const job of stale) {
    if (job.attempts >= job.maxAttempts) {
      job.status = JOB_STATUS.FAILED;
      job.finishedAt = new Date();
      job.error = `The worker stopped responding, and this job has already been attempted ${job.attempts} time(s).`;
      failed += 1;
    } else {
      job.status = JOB_STATUS.QUEUED;
      job.claimedBy = null;
      job.claimedAt = null;
      job.heartbeatAt = null;
      requeued += 1;
    }
    await job.save();
  }

  return { requeued, failed, examined: stale.length };
};

module.exports = mongoose.models.JudgeJob || mongoose.model('JudgeJob', judgeJobSchema);
module.exports.JOB_STATUS = JOB_STATUS;
