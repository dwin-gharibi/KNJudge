'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');

const { Schema } = mongoose;

const refreshTokenSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    jti: { type: String, required: true, unique: true, index: true },

    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: '' },
    replacedBy: { type: String, default: '' },

    userAgent: { type: String, default: '', maxlength: 300 },
    ip: { type: String, default: '', maxlength: 60 },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
refreshTokenSchema.index({ user: 1, revokedAt: 1 });

refreshTokenSchema.statics.hash = function hash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
};

refreshTokenSchema.virtual('isActive').get(function isActive() {
  return !this.revokedAt && this.expiresAt.getTime() > Date.now();
});

refreshTokenSchema.statics.revokeAllForUser = function revokeAllForUser(userId, reason = 'logout-all') {
  return this.updateMany(
    { user: userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
};

module.exports = mongoose.model('RefreshToken', refreshTokenSchema);
