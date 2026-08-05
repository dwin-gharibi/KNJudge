'use strict';

const mongoose = require('mongoose');
const config = require('../config/env');
const { SUBMISSION_STATUS } = require('../config/constants');

const { Schema } = mongoose;

const resultSchema = new Schema(
  {
    test: { type: Schema.Types.ObjectId, ref: 'Test', default: null },
    kind: { type: String, default: '' },
    title: { type: String, default: '' },
    description: { type: String, default: '' },
    group: { type: String, default: 'other' },
    mode: { type: String, enum: ['static', 'runtime', 'worker'], default: 'static' },
    weight: { type: Number, default: 1 },
    hidden: { type: Boolean, default: false },
    sample: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
    passed: { type: Boolean, default: false },
    skipped: { type: Boolean, default: false },
    pending: { type: Boolean, default: false },
    verified: { type: Boolean, default: true },
    source: { type: String, enum: ['server', 'sandbox'], default: 'server' },
    expected: { type: String, default: '' },
    actual: { type: String, default: '' },
    evidence: { type: [String], default: [] },
    error: { type: String, default: null },
    durationMs: { type: Number, default: 0 },
  },
  { _id: false },
);

const sourcesSchema = new Schema(
  {
    html: { type: String, default: '', maxlength: config.limits.maxSourceChars },
    css: { type: String, default: '', maxlength: config.limits.maxSourceChars },
    javascript: { type: String, default: '', maxlength: config.limits.maxSourceChars },
  },
  { _id: false },
);

const fileSchema = new Schema(
  {
    path: { type: String, required: true, maxlength: 120 },
    content: { type: String, default: '', maxlength: config.limits.maxSourceChars },
  },
  { _id: false },
);

const feedbackSchema = new Schema(
  {
    body: { type: String, default: '', maxlength: 5000 },
    author: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    scoreOverride: { type: Number, default: null, min: 0, max: 100 },
    createdAt: { type: Date, default: null },
    updatedAt: { type: Date, default: null },
  },
  { _id: false },
);

const submissionSchema = new Schema(
  {
    exercise: { type: Schema.Types.ObjectId, ref: 'Exercise', required: true, index: true },
    student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    revision: { type: Number, default: 1, min: 1 },

    sources: { type: sourcesSchema, required: true },
    files: { type: [fileSchema], default: [] },

    status: {
      type: String,
      enum: Object.values(SUBMISSION_STATUS),
      default: SUBMISSION_STATUS.GRADED,
      index: true,
    },

    score: { type: Number, default: 0, min: 0, max: 100, index: true },
    verifiedScore: { type: Number, default: 0, min: 0, max: 100 },
    runtimeScore: { type: Number, default: 0, min: 0, max: 100 },
    coverage: { type: Number, default: 0, min: 0, max: 100 },
    archive: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset', default: null },
    judgeStatus: {
      type: String,
      enum: ['none', 'queued', 'running', 'done', 'failed'],
      default: 'none',
      index: true,
    },
    judgeJob: { type: mongoose.Schema.Types.ObjectId, ref: 'JudgeJob', default: null },
    judgeOutput: {
      stdout: { type: String, default: '' },
      stderr: { type: String, default: '' },
      exitCode: { type: Number, default: null },
      durationMs: { type: Number, default: 0 },
    },
    scorePolicy: { type: String, default: 'verified-only' },

    totals: {
      total: { type: Number, default: 0 },
      passed: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
      pending: { type: Number, default: 0 },
      samples: { type: Number, default: 0 },
    },

    results: { type: [resultSchema], default: [] },

    diagnostics: {
      html: { type: [Schema.Types.Mixed], default: [] },
      css: { type: [Schema.Types.Mixed], default: [] },
      js: { type: [Schema.Types.Mixed], default: [] },
    },
    analysis: { type: Schema.Types.Mixed, default: () => ({}) },

    feedback: { type: feedbackSchema, default: () => ({}) },

    late: { type: Boolean, default: false },
    timeSpentMs: { type: Number, default: 0, min: 0 },

    gradingDurationMs: { type: Number, default: 0 },
    gradedAt: { type: Date, default: null },
    runtimeMergedAt: { type: Date, default: null },

    meta: {
      ip: { type: String, default: '' },
      userAgent: { type: String, default: '' },
    },
  },
  { timestamps: true },
);

submissionSchema.index({ exercise: 1, student: 1, revision: -1 });
submissionSchema.index({ student: 1, createdAt: -1 });
submissionSchema.index({ exercise: 1, score: -1, createdAt: 1 });
submissionSchema.index({ createdAt: -1 });

submissionSchema.virtual('effectiveScore').get(function effectiveScore() {
  return this.feedback && this.feedback.scoreOverride !== null && this.feedback.scoreOverride !== undefined
    ? this.feedback.scoreOverride
    : this.score;
});

submissionSchema.methods.toStudentJSON = function toStudentJSON({ includeSources = true } = {}) {
  return {
    id: String(this._id),
    exercise: this.populated('exercise') && this.exercise
      ? { id: String(this.exercise._id), title: this.exercise.title, slug: this.exercise.slug }
      : String(this.exercise),
    student: String(this.student?._id || this.student),
    revision: this.revision,
    status: this.status,
    score: this.score,
    verifiedScore: this.verifiedScore,
    judgeStatus: this.judgeStatus,
    runtimeScore: this.runtimeScore,
    effectiveScore: this.effectiveScore,
    coverage: this.coverage,
    scorePolicy: this.scorePolicy,
    totals: this.totals,
    late: this.late,
    timeSpentMs: this.timeSpentMs,
    results: (this.results || []).map((result) => (result.hidden
      ? {
        test: result.test ? String(result.test) : null,
        title: 'Hidden test',
        description: '',
        kind: null,
        group: result.group,
        mode: result.mode,
        weight: result.weight,
        hidden: true,
        passed: result.passed,
        skipped: result.skipped,
        pending: result.pending,
        verified: result.verified,
        expected: '',
        actual: '',
        evidence: [],
        order: result.order,
      }
      : {
        test: result.test ? String(result.test) : null,
        title: result.title,
        description: result.description,
        kind: result.kind,
        group: result.group,
        mode: result.mode,
        weight: result.weight,
        hidden: false,
        passed: result.passed,
        skipped: result.skipped,
        pending: result.pending,
        verified: result.verified,
        source: result.source,
        expected: result.expected,
        actual: result.actual,
        evidence: result.evidence,
        error: result.error,
        durationMs: result.durationMs,
        order: result.order,
      })),
    diagnostics: this.diagnostics,
    analysis: this.analysis,
    feedback: this.feedback && this.feedback.body
      ? {
        body: this.feedback.body,
        scoreOverride: this.feedback.scoreOverride,
        author: this.feedback.author ? String(this.feedback.author) : null,
        createdAt: this.feedback.createdAt,
        updatedAt: this.feedback.updatedAt,
      }
      : null,
    ...(includeSources ? { sources: this.sources, files: this.files || [] } : {}),
    gradedAt: this.gradedAt,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

submissionSchema.methods.toStaffJSON = function toStaffJSON() {
  const base = this.toStudentJSON({ includeSources: true });
  return {
    ...base,
    student: this.populated('student') && this.student
      ? {
        id: String(this.student._id),
        name: this.student.name,
        email: this.student.email,
        studentId: this.student.studentId || null,
        avatarSeed: this.student.avatarSeed,
      }
      : String(this.student),
    results: (this.results || []).map((result) => ({
      test: result.test ? String(result.test) : null,
      title: result.title,
      description: result.description,
      kind: result.kind,
      group: result.group,
      mode: result.mode,
      weight: result.weight,
      hidden: result.hidden,
      passed: result.passed,
      skipped: result.skipped,
      pending: result.pending,
      verified: result.verified,
      source: result.source,
      expected: result.expected,
      actual: result.actual,
      evidence: result.evidence,
      error: result.error,
      durationMs: result.durationMs,
      order: result.order,
    })),
    gradingDurationMs: this.gradingDurationMs,
    runtimeMergedAt: this.runtimeMergedAt,
    meta: this.meta,
  };
};

submissionSchema.methods.toListJSON = function toListJSON() {
  return {
    id: String(this._id),
    exercise: this.populated('exercise') && this.exercise
      ? { id: String(this.exercise._id), title: this.exercise.title, slug: this.exercise.slug }
      : String(this.exercise),
    student: this.populated('student') && this.student
      ? {
        id: String(this.student._id),
        name: this.student.name,
        studentId: this.student.studentId || null,
        avatarSeed: this.student.avatarSeed,
      }
      : String(this.student),
    revision: this.revision,
    status: this.status,
    score: this.score,
    verifiedScore: this.verifiedScore,
    judgeStatus: this.judgeStatus,
    effectiveScore: this.effectiveScore,
    coverage: this.coverage,
    totals: this.totals,
    late: this.late,
    hasFeedback: Boolean(this.feedback && this.feedback.body),
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('Submission', submissionSchema);
