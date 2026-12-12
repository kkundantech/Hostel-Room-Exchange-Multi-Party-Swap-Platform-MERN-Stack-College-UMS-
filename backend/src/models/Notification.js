const mongoose = require('mongoose');
const { NOTIFICATION_TYPES } = require('../constants/auditActions');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const notificationSchema = new mongoose.Schema(
  {
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    notification_type: {
      type: String,
      enum: Object.values(NOTIFICATION_TYPES),
      default: NOTIFICATION_TYPES.SYSTEM_ALERT,
    },
    title: { type: String, required: true },
    message: { type: String, required: true },
    is_read: { type: Boolean, default: false, index: true },
    related_proposal: { type: mongoose.Schema.Types.ObjectId, ref: 'ExchangeProposal', default: null },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: false },
  }
);

notificationSchema.index({ recipient: 1, is_read: 1, created_at: -1 });
notificationSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('Notification', notificationSchema);
