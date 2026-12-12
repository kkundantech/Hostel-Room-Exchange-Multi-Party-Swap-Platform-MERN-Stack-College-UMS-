const mongoose = require('mongoose');
const { REQUEST_STATUSES, ROOM_TYPES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const internalNoteSchema = new mongoose.Schema(
  {
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    author_email: { type: String, default: '' },
    note: { type: String, required: true },
    created_at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const exchangeRequestSchema = new mongoose.Schema(
  {
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    current_bed: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', required: true },
    preferred_hostel: { type: mongoose.Schema.Types.ObjectId, ref: 'Hostel', default: null },
    preferred_block: { type: mongoose.Schema.Types.ObjectId, ref: 'HostelBlock', default: null },
    preferred_room_type: {
      type: String,
      enum: [...Object.values(ROOM_TYPES), ''],
      default: '',
    },
    preferred_floor: { type: String, trim: true, default: '' },
    preferred_bed: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', default: null },
    reason: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: Object.values(REQUEST_STATUSES),
      default: REQUEST_STATUSES.OPEN,
      index: true,
    },
    assigned_to: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    assignment_notes: { type: String, default: '' },
    internal_notes: { type: [internalNoteSchema], default: [] },
    expires_at: {
      type: Date,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      index: true,
    },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

// At most ONE active exchange request (OPEN or MATCHED) per student at a time
exchangeRequestSchema.index(
  { student: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: [REQUEST_STATUSES.OPEN, REQUEST_STATUSES.MATCHED] },
    },
  }
);

exchangeRequestSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('ExchangeRequest', exchangeRequestSchema);
