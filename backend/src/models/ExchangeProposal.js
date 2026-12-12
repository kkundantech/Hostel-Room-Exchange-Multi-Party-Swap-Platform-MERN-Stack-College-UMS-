const mongoose = require('mongoose');
const crypto = require('crypto');
const { PROPOSAL_STATUSES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const participantSchema = new mongoose.Schema(
  {
    step_order: { type: Number, required: true, min: 0 },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    exchange_request: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExchangeRequest',
      required: true,
    },
    current_bed: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', required: true },
    proposed_bed: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', required: true },
    current_bed_label: { type: String, default: '' },
    proposed_bed_label: { type: String, default: '' },
    accepted: { type: Boolean, default: false },
    declined: { type: Boolean, default: false },
    responded_at: { type: Date, default: null },
    comments: { type: String, default: '' },
  },
  { _id: false }
);

const exchangeProposalSchema = new mongoose.Schema(
  {
    reference_code: {
      type: String,
      unique: true,
      default: () => `SWP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    },
    cycle_length: { type: Number, required: true, min: 2, max: 10 },
    cycle_signature: { type: String, default: '', index: true },
    status: {
      type: String,
      enum: Object.values(PROPOSAL_STATUSES),
      default: PROPOSAL_STATUSES.PENDING_ACCEPTANCE,
      index: true,
    },
    execution_lock: { type: String, default: null },
    expires_at: { type: Date, required: true, index: true },
    participants: { type: [participantSchema], default: [] },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

exchangeProposalSchema.index({ 'participants.student': 1 });
exchangeProposalSchema.index({ 'participants.exchange_request': 1 });
exchangeProposalSchema.index({ status: 1, expires_at: 1 });

exchangeProposalSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('ExchangeProposal', exchangeProposalSchema);
