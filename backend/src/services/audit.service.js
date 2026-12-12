const AuditEntry = require('../models/AuditEntry');
const { extractRequestContext } = require('../utils/requestContext');
const logger = require('../config/logger');

async function logAudit({
  actor = null,
  actorEmail = '',
  action,
  targetType = '',
  targetId = '',
  description = '',
  metadata = {},
  req = null,
  session = null,
}) {
  try {
    const ctx = extractRequestContext(req);
    const resolvedActorId = actor?._id || actor?.id || (typeof actor === 'string' ? actor : null);
    const resolvedEmail = actorEmail || actor?.email || 'system';

    const doc = {
      actor: resolvedActorId,
      actor_email: resolvedEmail,
      action,
      target_type: targetType,
      target_id: targetId ? String(targetId) : '',
      description,
      metadata: metadata || {},
      ip_address: ctx.ip_address,
      user_agent: ctx.user_agent,
    };

    if (session) {
      await AuditEntry.create([doc], { session });
    } else {
      await AuditEntry.create(doc);
    }
  } catch (err) {
    logger.warn('Audit log write failed silently', { action, error: err.message });
  }
}

module.exports = {
  logAudit,
};
