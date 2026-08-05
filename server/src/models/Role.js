'use strict';

const mongoose = require('mongoose');
const { normalisePermissions, DEFAULT_ROLES } = require('../config/permissions');

const { Schema } = mongoose;

const roleSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      minlength: 2,
      maxlength: 32,
      match: [/^[a-z][a-z0-9-]*$/, 'A role key is lowercase letters, digits and hyphens'],
    },

    name: {
      fa: { type: String, required: true, trim: true, maxlength: 60 },
      en: { type: String, required: true, trim: true, maxlength: 60 },
    },
    description: {
      fa: { type: String, default: '', trim: true, maxlength: 240 },
      en: { type: String, default: '', trim: true, maxlength: 240 },
    },
    rank: { type: Number, default: 0, min: 0, max: 100, index: true },

    permissions: {
      type: [String],
      default: [],
      set: normalisePermissions,
    },

    system: { type: Boolean, default: false },
    assignable: { type: Boolean, default: true },
    colour: { type: String, default: '', trim: true, maxlength: 24 },
  },
  { timestamps: true },
);

roleSchema.index({ rank: 1, key: 1 });

roleSchema.methods.toJSON = function toJSON() {
  return {
    id: String(this._id),
    key: this.key,
    name: this.name,
    description: this.description,
    rank: this.rank,
    permissions: this.permissions,
    system: this.system,
    assignable: this.assignable,
    colour: this.colour,
  };
};

roleSchema.statics.ensureDefaults = async function ensureDefaults() {
  const created = [];
  for (const definition of DEFAULT_ROLES) {
    const existing = await this.findOne({ key: definition.key });
    if (existing) continue;
    await this.create(definition);
    created.push(definition.key);
  }
  return created;
};

module.exports = mongoose.models.Role || mongoose.model('Role', roleSchema);
