const cron = require('node-cron');
const env = require('../config/env');
const logger = require('../config/logger');
const ExchangeProposal = require('../models/ExchangeProposal');
const ExchangeRequest = require('../models/ExchangeRequest');
const WardenProfile = require('../models/WardenProfile');
const { PROPOSAL_STATUSES, REQUEST_STATUSES } = require('../constants/statuses');
const { AUDIT_ACTIONS, NOTIFICATION_TYPES } = require('../constants/auditActions');
const { notifyUsers } = require('../services/notification.service');
const { logAudit } = require('../services/audit.service');

async function expireStaleProposals() {
  const now = new Date();
  const stale = await ExchangeProposal.find({
    status: { $in: [PROPOSAL_STATUSES.PENDING_ACCEPTANCE, PROPOSAL_STATUSES.PENDING_APPROVAL] },
    expires_at: { $lt: now },
  });

  let expiredCount = 0;
  for (const prop of stale) {
    prop.status = PROPOSAL_STATUSES.EXPIRED;
    await prop.save();

    await ExchangeRequest.updateMany(
      { _id: { $in: prop.participants.map((p) => p.exchange_request) }, status: REQUEST_STATUSES.MATCHED },
      { $set: { status: REQUEST_STATUSES.OPEN } }
    );

    await notifyUsers(
      prop.participants.map((p) => p.student),
      {
        notificationType: NOTIFICATION_TYPES.REQUEST_EXPIRED,
        title: 'Swap Proposal Expired',
        message: `Proposal ${prop.reference_code} expired before completion. Your exchange request is OPEN again for rematching.`,
        relatedProposalId: prop._id,
      }
    );

    await logAudit({
      action: AUDIT_ACTIONS.PROPOSAL_EXPIRED,
      targetType: 'ExchangeProposal',
      targetId: prop._id,
      description: `Automated job expired stale proposal ${prop.reference_code}`,
    });

    expiredCount += 1;
  }
  return expiredCount;
}

async function expireStaleRequests() {
  const now = new Date();
  const res = await ExchangeRequest.updateMany(
    { status: REQUEST_STATUSES.OPEN, expires_at: { $lt: now } },
    { $set: { status: REQUEST_STATUSES.EXPIRED } }
  );
  return res.modifiedCount || 0;
}

async function sendWardenApprovalReminders() {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const oldPending = await ExchangeProposal.find({
    status: PROPOSAL_STATUSES.PENDING_APPROVAL,
    updated_at: { $lt: cutoff },
  });
  if (oldPending.length === 0) return 0;

  const wardens = await WardenProfile.find({}).select('user');
  const wardenUserIds = wardens.map((w) => w.user);
  await notifyUsers(wardenUserIds, {
    notificationType: NOTIFICATION_TYPES.APPROVAL_REMINDER,
    title: 'Pending Exchange Approvals Reminder',
    message: `${oldPending.length} multi-party swap proposal(s) have been awaiting warden authorization for over 24 hours.`,
  });
  return oldPending.length;
}

let scheduledTasks = [];

function startScheduledJobs() {
  if (!env.enableCronJobs || scheduledTasks.length > 0) return;

  // Run proposal expiry sweep every 15 minutes
  scheduledTasks.push(
    cron.schedule('*/15 * * * *', async () => {
      try {
        const expP = await expireStaleProposals();
        const expR = await expireStaleRequests();
        if (expP > 0 || expR > 0) {
          logger.info('Scheduled expiry sweep completed', { expiredProposals: expP, expiredRequests: expR });
        }
      } catch (err) {
        logger.error('Scheduled expiry sweep error', { error: err.message });
      }
    })
  );

  // Run daily warden approval reminder at 09:00
  scheduledTasks.push(
    cron.schedule('0 9 * * *', async () => {
      try {
        await sendWardenApprovalReminders();
      } catch (err) {
        logger.error('Scheduled reminder error', { error: err.message });
      }
    })
  );

  logger.info('Background node-cron jobs initialized');
}

function stopScheduledJobs() {
  for (const task of scheduledTasks) {
    task.stop();
  }
  scheduledTasks = [];
}

module.exports = {
  expireStaleProposals,
  expireStaleRequests,
  sendWardenApprovalReminders,
  startScheduledJobs,
  stopScheduledJobs,
};
