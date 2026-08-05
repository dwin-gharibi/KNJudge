'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const groupSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    slug: {
      type: String, required: true, unique: true, trim: true, lowercase: true, maxlength: 140,
    },
    description: { type: String, default: '', trim: true, maxlength: 600 },

    term: { type: String, default: '', trim: true, maxlength: 40, index: true },

    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    staff: [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
    members: [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],

    exercises: [{ type: Schema.Types.ObjectId, ref: 'Exercise' }],
    archived: { type: Boolean, default: false, index: true },

    joinCode: { type: String, default: null, trim: true, maxlength: 24, index: true, sparse: true },
    joinOpen: { type: Boolean, default: false },
  },
  { timestamps: true },
);

groupSchema.index({ archived: 1, term: 1, name: 1 });
groupSchema.index({ members: 1, archived: 1 });

groupSchema.virtual('memberCount').get(function memberCount() {
  return this.members?.length || 0;
});

groupSchema.methods.toJSON = function toJSON() {
  return {
    id: String(this._id),
    name: this.name,
    slug: this.slug,
    description: this.description,
    term: this.term,
    owner: this.owner && this.owner.name
      ? { id: String(this.owner._id), name: this.owner.name }
      : String(this.owner),
    staffCount: this.staff?.length || 0,
    memberCount: this.members?.length || 0,
    exerciseCount: this.exercises?.length || 0,
    archived: this.archived,
    joinOpen: this.joinOpen,
    joinCode: this.joinCode,
    createdAt: this.createdAt,
  };
};

groupSchema.statics.buildSlug = async function buildSlug(name, excludeId = null) {
  const base = String(name || 'group')
    .toLowerCase()
    .replace(/[^\w؀-ۿ]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'group';

  let candidate = base;
  let suffix = 1;
  for (;;) {
    const clash = await this.findOne({
      slug: candidate,
      ...(excludeId ? { _id: mongoose.trusted({ $ne: excludeId }) } : {}),
    }).select('_id').lean();
    if (!clash) return candidate;
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
};

groupSchema.statics.visibleExercisesFor = async function visibleExercisesFor(userId) {
  const groups = await this.find({ members: userId, archived: false }).select('exercises').lean();
  if (groups.length === 0) return null;
  if (groups.some((group) => !group.exercises?.length)) return null;
  return [...new Set(groups.flatMap((group) => group.exercises.map(String)))];
};

module.exports = mongoose.models.Group || mongoose.model('Group', groupSchema);
