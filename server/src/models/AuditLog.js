'use strict';

const mongoose = require('mongoose');
const { AUDIT_ACTIONS } = require('../config/constants');

const { Schema } = mongoose;

const auditLogSchema = new Schema(
  {
    actor: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    actorName: { type: String, default: '' },
    actorRole: { type: String, default: '' },

    action: {
      type: String,
      required: true,
      enum: Object.values(AUDIT_ACTIONS),
      index: true,
    },

    entityType: { type: String, default: '', index: true },
    entityId: { type: String, default: '', index: true },

    meta: { type: Schema.Types.Mixed, default: () => ({}) },

    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    requestId: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 365 });

auditLogSchema.methods.toJSONSafe = function toJSONSafe() {
  return {
    id: String(this._id),
    actor: this.actor ? String(this.actor) : null,
    actorName: this.actorName,
    actorRole: this.actorRole,
    action: this.action,
    entityType: this.entityType,
    entityId: this.entityId,
    meta: this.meta,
    ip: this.ip,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('AuditLog', auditLogSchema);
