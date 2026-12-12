const Notification = require('../models/Notification');
const { NOTIFICATION_TYPES } = require('../constants/auditActions');

async function createNotification({
  recipientId,
  notificationType = NOTIFICATION_TYPES.SYSTEM_ALERT,
  title,
  message,
  relatedProposalId = null,
}) {
  if (!recipientId) return null;
  return Notification.create({
    recipient: recipientId,
    notification_type: notificationType,
    title,
    message,
    related_proposal: relatedProposalId || null,
  });
}

async function notifyUsers(recipientIds, payload) {
  const uniqueIds = [...new Set(recipientIds.filter(Boolean).map((id) => String(id)))];
  if (uniqueIds.length === 0) return [];
  const docs = uniqueIds.map((recipient) => ({
    recipient,
    notification_type: payload.notificationType || NOTIFICATION_TYPES.SYSTEM_ALERT,
    title: payload.title,
    message: payload.message,
    related_proposal: payload.relatedProposalId || null,
  }));
  return Notification.insertMany(docs);
}

module.exports = {
  createNotification,
  notifyUsers,
};
