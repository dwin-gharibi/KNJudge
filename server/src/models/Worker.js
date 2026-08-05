'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const workerSchema = new Schema(
  {
    workerId: { type: String, required: true, unique: true, maxlength: 80 },

    hostname: { type: String, default: '', maxlength: 160 },
    version: { type: String, default: '', maxlength: 40 },

    judges: { type: [String], default: [] },

    concurrency: { type: Number, default: 1, min: 1, max: 64 },

    status: {
      type: String,
      enum: ['idle', 'busy', 'draining', 'offline'],
      default: 'idle',
      index: true,
    },

    currentJobs: { type: Number, default: 0, min: 0 },

    stats: {
      claimed: { type: Number, default: 0 },
      succeeded: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
      totalDurationMs: { type: Number, default: 0 },
    },

    lastSeenAt: { type: Date, default: Date.now, index: true },
    registeredAt: { type: Date, default: Date.now },

    expiresAt: { type: Date, default: () => new Date(Date.now() + 86400_000), index: true },
  },
  { timestamps: true },
);

workerSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'worker_ttl' });

workerSchema.methods.isAlive = function isAlive(timeoutMs = 120_000) {
  return Date.now() - this.lastSeenAt.getTime() < timeoutMs;
};

workerSchema.methods.toJSON = function toJSON() {
  return {
    id: String(this._id),
    workerId: this.workerId,
    hostname: this.hostname,
    version: this.version,
    judges: this.judges,
    concurrency: this.concurrency,
    status: this.isAlive() ? this.status : 'offline',
    currentJobs: this.currentJobs,
    stats: this.stats,
    lastSeenAt: this.lastSeenAt,
    registeredAt: this.registeredAt,
    alive: this.isAlive(),
  };
};

module.exports = mongoose.models.Worker || mongoose.model('Worker', workerSchema);
