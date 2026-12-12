const mongoose = require('mongoose');
const { APPROVAL_DECISIONS } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const approvalSchema = new mongoose.Schema(
  {
    proposal: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExchangeProposal',
      default: null,
    },
    direct_request: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExchangeRequest',
      default: null,
    },
    approver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    decision: {
      type: String,
      enum: Object.values(APPROVAL_DECISIONS),
      required: true,
      index: true,
    },
    remarks: { type: String, default: '' },
    decided_at: { type: Date, default: Date.now, index: true },
  },
  {
    timestamps: false,
  }
);

approvalSchema.index(
  { proposal: 1 },
  { unique: true, partialFilterExpression: { proposal: { $type: 'objectId' } } }
);
approvalSchema.index(
  { direct_request: 1 },
  { unique: true, partialFilterExpression: { direct_request: { $type: 'objectId' } } }
);

approvalSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('Approval', approvalSchema);
