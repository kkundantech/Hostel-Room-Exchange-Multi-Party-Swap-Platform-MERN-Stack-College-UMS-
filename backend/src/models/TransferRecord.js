const mongoose = require('mongoose');
const { TRANSFER_TYPES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const transferRecordSchema = new mongoose.Schema(
  {
    proposal: { type: mongoose.Schema.Types.ObjectId, ref: 'ExchangeProposal', default: null, index: true },
    direct_request: { type: mongoose.Schema.Types.ObjectId, ref: 'ExchangeRequest', default: null, index: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    old_bed: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', required: true },
    new_bed: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', required: true },
    old_bed_label: { type: String, required: true },
    new_bed_label: { type: String, required: true },
    transfer_type: {
      type: String,
      enum: Object.values(TRANSFER_TYPES),
      default: TRANSFER_TYPES.CYCLE,
    },
    approved_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    transferred_at: { type: Date, default: Date.now, index: true },
  },
  {
    timestamps: false,
  }
);

transferRecordSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('TransferRecord', transferRecordSchema);
