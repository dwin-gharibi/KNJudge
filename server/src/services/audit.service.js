'use strict';

const AuditLog = require('../models/AuditLog');
const logger = require('../utils/logger');

const pending = new Set();

function record({ req, action, entityType = '', entityId = '', meta = {}, actor = null }) {
  const subject = actor || req?.user || null;

  const entry = {
    actor: subject?._id || null,
    actorName: subject?.name || '',
    actorRole: subject?.role || '',
    action,
    entityType,
    entityId: entityId ? String(entityId) : '',
    meta: logger.redact(meta),
    ip: String(req?.ip || '').slice(0, 60),
    userAgent: String(req?.get?.('user-agent') || '').slice(0, 300),
    requestId: req?.id || '',
  };

  const write = AuditLog.create(entry)
    .catch((error) => {
      logger.warn('Failed to write audit log entry', { action, message: error.message });
    })
    .finally(() => pending.delete(write));

  pending.add(write);
}

async function flush() {
  while (pending.size > 0) await Promise.all([...pending]);
}

module.exports = { record, flush };
