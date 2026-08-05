'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');

const { Schema } = mongoose;

const invitationSchema = new Schema(
  {
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 160,
      index: true,
    },
    name: { type: String, default: '', trim: true, maxlength: 120 },
    studentId: { type: String, default: '', trim: true, maxlength: 40 },

    role: { type: String, required: true, trim: true, lowercase: true, maxlength: 32 },

    group: { type: Schema.Types.ObjectId, ref: 'Group', default: null, index: true },

    tokenHash: { type: String, required: true, unique: true, maxlength: 64 },

    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    expiresAt: { type: Date, required: true, index: true },
    acceptedAt: { type: Date, default: null },
    acceptedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

invitationSchema.index({ email: 1, acceptedAt: 1, revokedAt: 1 });

invitationSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 7 * 24 * 60 * 60, name: 'invitation_ttl' },
);

invitationSchema.virtual('status').get(function status() {
  if (this.revokedAt) return 'revoked';
  if (this.acceptedAt) return 'accepted';
  if (this.expiresAt.getTime() < Date.now()) return 'expired';
  return 'pending';
});

invitationSchema.methods.toJSON = function toJSON() {
  return {
    id: String(this._id),
    email: this.email,
    name: this.name,
    studentId: this.studentId,
    role: this.role,
    group: this.group ? String(this.group) : null,
    status: this.status,
    expiresAt: this.expiresAt,
    acceptedAt: this.acceptedAt,
    createdAt: this.createdAt,
  };
};

invitationSchema.statics.hashToken = function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
};

invitationSchema.statics.mintToken = function mintToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: this.hashToken(token) };
};

invitationSchema.statics.findRedeemable = async function findRedeemable(token) {
  if (!token) return null;
  const invitation = await this.findOne({ tokenHash: this.hashToken(token) });
  if (!invitation) return null;
  if (invitation.status !== 'pending') return null;
  return invitation;
};

module.exports = mongoose.models.Invitation || mongoose.model('Invitation', invitationSchema);
