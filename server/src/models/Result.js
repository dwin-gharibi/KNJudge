'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const resultSchema = new Schema(
  {
    submission: { type: Schema.Types.ObjectId, ref: 'Submission', required: true, index: true },
    exercise: { type: Schema.Types.ObjectId, ref: 'Exercise', required: true, index: true },
    student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    test: { type: Schema.Types.ObjectId, ref: 'Test', default: null, index: true },

    kind: { type: String, default: '', index: true },
    group: { type: String, default: 'other', index: true },
    mode: { type: String, enum: ['static', 'runtime', 'worker'], default: 'static' },
    weight: { type: Number, default: 1 },
    hidden: { type: Boolean, default: false },

    passed: { type: Boolean, default: false, index: true },
    skipped: { type: Boolean, default: false },
    verified: { type: Boolean, default: true },
    durationMs: { type: Number, default: 0 },
    revision: { type: Number, default: 1 },
    submittedAt: { type: Date, required: true, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

resultSchema.index({ exercise: 1, test: 1, passed: 1 });
resultSchema.index({ student: 1, submittedAt: -1 });
resultSchema.index({ exercise: 1, submittedAt: -1 });

resultSchema.statics.replaceForSubmission = async function replaceForSubmission(submission) {
  const rows = (submission.results || []).map((result) => ({
    submission: submission._id,
    exercise: submission.exercise,
    student: submission.student,
    test: result.test || null,
    kind: result.kind,
    group: result.group,
    mode: result.mode,
    weight: result.weight,
    hidden: result.hidden,
    passed: result.passed,
    skipped: result.skipped,
    verified: result.verified,
    durationMs: result.durationMs,
    revision: submission.revision,
    submittedAt: submission.createdAt || new Date(),
  }));

  await this.deleteMany({ submission: submission._id });
  if (rows.length > 0) await this.insertMany(rows, { ordered: false });
  return rows.length;
};

module.exports = mongoose.model('Result', resultSchema);
