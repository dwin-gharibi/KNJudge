'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const assetSchema = new Schema(
  {
    file: { type: Schema.Types.ObjectId, required: true, index: true },

    purpose: {
      type: String,
      required: true,
      enum: [
        'exercise-starter',
        'exercise-attachment',
        'exercise-solution',
        'submission-archive',
        'judge-bundle',
        'avatar',
        'import',
        'other',
      ],
      index: true,
    },

    filename: { type: String, required: true, trim: true, maxlength: 200 },
    contentType: { type: String, required: true, trim: true, maxlength: 120 },
    size: { type: Number, required: true, min: 0 },

    checksum: { type: String, required: true, index: true, maxlength: 64 },

    archive: {
      isArchive: { type: Boolean, default: false },
      entryCount: { type: Number, default: 0 },
      totalSize: { type: Number, default: 0 },
      entries: {
        type: [{ _id: false, name: String, size: Number }],
        default: [],
      },
    },

    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    exercise: { type: Schema.Types.ObjectId, ref: 'Exercise', default: null, index: true },
    submission: { type: Schema.Types.ObjectId, ref: 'Submission', default: null, index: true },
    attached: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

assetSchema.index({ purpose: 1, createdAt: -1 });
assetSchema.index({ attached: 1, createdAt: 1 });

assetSchema.methods.toJSON = function toJSON() {
  return {
    id: String(this._id),
    filename: this.filename,
    contentType: this.contentType,
    size: this.size,
    checksum: this.checksum,
    purpose: this.purpose,
    archive: this.archive?.isArchive
      ? {
        entryCount: this.archive.entryCount,
        totalSize: this.archive.totalSize,
        entries: this.archive.entries,
      }
      : null,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.models.Asset || mongoose.model('Asset', assetSchema);
