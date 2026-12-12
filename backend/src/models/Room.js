const mongoose = require('mongoose');
const { ROOM_TYPES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const roomSchema = new mongoose.Schema(
  {
    block: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HostelBlock',
      required: true,
    },
    hostel: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Hostel',
      required: true,
      index: true,
    },
    room_number: { type: String, trim: true, required: true },
    floor: { type: Number, default: 1, min: 0 },
    room_type: {
      type: String,
      enum: Object.values(ROOM_TYPES),
      default: ROOM_TYPES.DOUBLE,
    },
    capacity: { type: Number, default: 2, min: 1, max: 6 },
    is_active: { type: Boolean, default: true, index: true },
    is_available_for_exchange: { type: Boolean, default: true, index: true },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

roomSchema.index({ block: 1, room_number: 1 }, { unique: true });
roomSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('Room', roomSchema);
