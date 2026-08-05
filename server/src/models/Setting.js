'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const settingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: 'singleton' },

    branding: {
      siteName: { type: String, default: 'KNJudge', trim: true, maxlength: 60 },
      tagline: {
        fa: { type: String, default: 'سامانه تمرین و ارزیابی خودکار', maxlength: 160 },
        en: { type: String, default: 'Automated exercise & assessment platform', maxlength: 160 },
      },
      accentColour: { type: String, default: '#5b6cff', maxlength: 24 },
      supportEmail: { type: String, default: '', trim: true, maxlength: 160 },
      footerNote: { type: String, default: '', maxlength: 300 },
    },

    auth: {
      registrationMode: {
        type: String, enum: ['open', 'invite-only', 'closed'], default: 'open',
      },
      defaultRole: { type: String, default: 'student', trim: true, maxlength: 32 },
      defaultLocale: { type: String, enum: ['fa', 'en'], default: 'fa' },
      allowSelfEnrolment: { type: Boolean, default: true },
      sessionIdleMinutes: { type: Number, default: 0, min: 0, max: 10080 },
    },

    grading: {
      defaultScorePolicy: {
        type: String, enum: ['verified-only', 'combined'], default: 'verified-only',
      },
      defaultMaxSubmissions: { type: Number, default: 0, min: 0, max: 1000 },
      defaultAllowLate: { type: Boolean, default: true },
      latePenaltyPercentPerDay: { type: Number, default: 0, min: 0, max: 100 },
      showHiddenTestTitles: { type: Boolean, default: true },
      revealSolutionAfterPass: { type: Boolean, default: false },
    },

    judging: {
      enabledJudges: {
        type: [String],
        default: ['static', 'runtime', 'jest', 'cypress', 'command', 'react', 'express'],
      },
      defaultTimeoutMs: { type: Number, default: 60_000, min: 1000, max: 900_000 },
      maxConcurrentJobs: { type: Number, default: 4, min: 1, max: 256 },
      jobRetryLimit: { type: Number, default: 2, min: 0, max: 10 },
      workerHeartbeatTimeoutMs: { type: Number, default: 120_000, min: 5000, max: 3_600_000 },
      keepArtifactsDays: { type: Number, default: 14, min: 0, max: 365 },
    },

    features: {
      leaderboard: { type: Boolean, default: true },
      publicLanding: { type: Boolean, default: true },
      groups: { type: Boolean, default: true },
      uploads: { type: Boolean, default: true },
      gradebook: { type: Boolean, default: true },
    },

    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

settingSchema.methods.toJSON = function toJSON() {
  return {
    branding: this.branding,
    auth: this.auth,
    grading: this.grading,
    judging: this.judging,
    features: this.features,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.models.Setting || mongoose.model('Setting', settingSchema);
