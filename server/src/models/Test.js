'use strict';

const mongoose = require('mongoose');
const { listKinds, getAssertion } = require('../services/grader/assertions');

const { Schema } = mongoose;

const testSchema = new Schema(
  {
    exercise: {
      type: Schema.Types.ObjectId,
      ref: 'Exercise',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Title is required'],
      trim: true,
      minlength: [2, 'Title must be at least 2 characters'],
      maxlength: [160, 'Title must be at most 160 characters'],
    },
    description: { type: String, default: '', trim: true, maxlength: 1000 },

    kind: {
      type: String,
      required: true,
      enum: {
        values: listKinds(),
        message: '"{VALUE}" is not a supported assertion kind',
      },
      index: true,
    },

    config: {
      type: Schema.Types.Mixed,
      default: () => ({}),
    },

    weight: {
      type: Number,
      default: 1,
      min: [0.1, 'Weight must be at least 0.1'],
      max: [100, 'Weight must be at most 100'],
    },

    hidden: { type: Boolean, default: false },

    sample: { type: Boolean, default: false },

    order: { type: Number, default: 0, index: true },
    active: { type: Boolean, default: true, index: true },

    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

testSchema.pre('validate', function normaliseSample(next) {
  if (this.sample) this.hidden = false;
  next();
});

testSchema.index({ exercise: 1, order: 1 });
testSchema.index({ exercise: 1, active: 1 });

testSchema.virtual('mode').get(function modeVirtual() {
  return getAssertion(this.kind)?.mode || 'static';
});

testSchema.virtual('group').get(function groupVirtual() {
  return getAssertion(this.kind)?.group || 'other';
});

testSchema.methods.toStudentJSON = function toStudentJSON() {
  if (this.hidden) {
    return {
      id: String(this._id),
      title: 'Hidden test',
      description: '',
      kind: null,
      mode: this.mode,
      group: this.group,
      weight: this.weight,
      hidden: true,
      sample: false,
      order: this.order,
    };
  }
  return {
    id: String(this._id),
    title: this.title,
    description: this.description,
    kind: this.kind,
    mode: this.mode,
    group: this.group,
    weight: this.weight,
    sample: this.sample,
    hidden: false,
    order: this.order,
    ...(this.mode === 'runtime' ? { config: this.config } : {}),
  };
};

testSchema.methods.toStaffJSON = function toStaffJSON() {
  return {
    id: String(this._id),
    exercise: String(this.exercise),
    title: this.title,
    description: this.description,
    kind: this.kind,
    mode: this.mode,
    group: this.group,
    config: this.config,
    weight: this.weight,
    hidden: this.hidden,
    sample: this.sample,
    order: this.order,
    active: this.active,
    createdBy: this.createdBy ? String(this.createdBy) : null,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model('Test', testSchema);
