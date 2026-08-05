'use strict';

const mongoose = require('mongoose');
const config = require('../config/env');
const { DIFFICULTY } = require('../config/constants');
const { SCORE_POLICIES } = require('../services/grader');

const { Schema } = mongoose;

const starterSchema = new Schema(
  {
    html: { type: String, default: '', maxlength: config.limits.maxSourceChars },
    css: { type: String, default: '', maxlength: config.limits.maxSourceChars },
    javascript: { type: String, default: '', maxlength: config.limits.maxSourceChars },
  },
  { _id: false },
);

const starterFileSchema = new Schema(
  {
    path: { type: String, required: true, maxlength: 120 },
    content: { type: String, default: '', maxlength: config.limits.maxSourceChars },
  },
  { _id: false },
);

const exerciseSchema = new Schema(
  {
    title: {
      type: String,
      required: [true, 'Title is required'],
      trim: true,
      minlength: [3, 'Title must be at least 3 characters'],
      maxlength: [160, 'Title must be at most 160 characters'],
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 180,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug may contain lowercase letters, digits and hyphens only'],
    },
    summary: { type: String, default: '', trim: true, maxlength: 300 },
    description: { type: String, default: '', maxlength: 20_000 },
    difficulty: {
      type: String,
      enum: Object.values(DIFFICULTY),
      default: DIFFICULTY.EASY,
      index: true,
    },
    tags: {
      type: [{ type: String, trim: true, lowercase: true, maxlength: 40 }],
      default: [],
      validate: [(value) => value.length <= 12, 'At most 12 tags are allowed'],
    },
    starter: { type: starterSchema, default: () => ({}) },
    starterFiles: { type: [starterFileSchema], default: [] },
    solution: { type: starterSchema, default: () => ({}), select: false },

    published: { type: Boolean, default: false, index: true },
    publishedAt: { type: Date, default: null },

    author: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    dueAt: { type: Date, default: null },
    allowLateSubmissions: { type: Boolean, default: true },

    maxSubmissions: {
      type: Number,
      default: 0,
      min: [0, 'maxSubmissions cannot be negative'],
      max: [config.limits.maxSubmissionsPerExercise, 'maxSubmissions is above the server limit'],
    },

    scorePolicy: {
      type: String,
      enum: Object.values(SCORE_POLICIES),
      default: SCORE_POLICIES.VERIFIED_ONLY,
    },

    judge: {
      type: {
        type: String,
        default: 'static',
        trim: true,
        maxlength: 40,
      },
      config: { type: mongoose.Schema.Types.Mixed, default: {} },
    },

    starterAsset: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset', default: null },
    solutionAsset: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset', default: null, select: false },
    attachments: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Asset' }],

    submissionMode: {
      type: String,
      enum: ['editor', 'upload', 'both'],
      default: 'editor',
    },

    editors: {
      html: { type: Boolean, default: true },
      css: { type: Boolean, default: true },
      javascript: { type: Boolean, default: true },
    },

    order: { type: Number, default: 0, index: true },

    stats: {
      testCount: { type: Number, default: 0 },
      totalWeight: { type: Number, default: 0 },
      submissionCount: { type: Number, default: 0 },
      solverCount: { type: Number, default: 0 },
      averageScore: { type: Number, default: 0 },
      bestScore: { type: Number, default: 0 },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

exerciseSchema.index({ published: 1, order: 1, createdAt: -1 });
exerciseSchema.index({ title: 'text', summary: 'text', description: 'text' });
exerciseSchema.index({ tags: 1 });

exerciseSchema.virtual('isOverdue').get(function isOverdue() {
  return Boolean(this.dueAt && this.dueAt.getTime() < Date.now());
});

exerciseSchema.statics.buildSlug = async function buildSlug(title, excludeId = null) {
  const base = slugify(title);
  let candidate = base;
  let suffix = 1;

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const query = { slug: candidate };
    if (excludeId) query._id = mongoose.trusted({ $ne: excludeId });
    const existing = await this.findOne(query).select('_id').lean();
    if (!existing) return candidate;
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
  return `${base}-${Date.now().toString(36)}`;
};

function slugify(input) {
  const text = String(input || '').trim().toLowerCase();
  const latin = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  if (latin) return latin;
  const transliterated = text
    .replace(/[‌‎‏]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/[^؀-ۿ\-0-9]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  const encoded = transliterated
    ? Buffer.from(transliterated).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24)
    : '';
  return `exercise-${encoded || Date.now().toString(36)}`;
}

exerciseSchema.methods.toStudentJSON = function toStudentJSON() {
  return {
    id: String(this._id),
    title: this.title,
    slug: this.slug,
    summary: this.summary,
    description: this.description,
    difficulty: this.difficulty,
    tags: this.tags,
    starter: {
      html: this.starter?.html || '',
      css: this.starter?.css || '',
      javascript: this.starter?.javascript || '',
    },
    starterFiles: (this.starterFiles || []).map((file) => ({ path: file.path, content: file.content })),
    editors: {
      html: this.editors?.html !== false,
      css: this.editors?.css !== false,
      javascript: this.editors?.javascript !== false,
    },
    dueAt: this.dueAt,
    allowLateSubmissions: this.allowLateSubmissions,
    maxSubmissions: this.maxSubmissions,
    scorePolicy: this.scorePolicy,
    judge: { type: this.judge?.type || 'static' },
    submissionMode: this.submissionMode || 'editor',
    starterAsset: this.starterAsset ? String(this.starterAsset) : null,
    attachments: (this.attachments || []).map(String),
    published: this.published,
    publishedAt: this.publishedAt,
    order: this.order,
    stats: {
      testCount: this.stats?.testCount || 0,
      totalWeight: this.stats?.totalWeight || 0,
      submissionCount: this.stats?.submissionCount || 0,
      solverCount: this.stats?.solverCount || 0,
      averageScore: this.stats?.averageScore || 0,
    },
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

exerciseSchema.methods.toStaffJSON = function toStaffJSON() {
  const base = this.toStudentJSON();
  return {
    ...base,
    judge: { type: this.judge?.type || 'static', config: this.judge?.config || {} },
    solutionAsset: this.solutionAsset ? String(this.solutionAsset) : null,
    author: this.populated('author') && this.author
      ? { id: String(this.author._id), name: this.author.name, role: this.author.role }
      : this.author
        ? String(this.author)
        : null,
    ...(this.solution ? {
      solution: {
        html: this.solution.html || '',
        css: this.solution.css || '',
        javascript: this.solution.javascript || '',
      },
    } : {}),
    stats: this.stats,
  };
};

module.exports = mongoose.model('Exercise', exerciseSchema);
module.exports.slugify = slugify;
