const mongoose = require('mongoose');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const roomAllocationSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    bed: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Bed',
      required: true,
    },
    allocated_at: { type: Date, default: Date.now },
    released_at: { type: Date, default: null },
    is_active: { type: Boolean, default: true, index: true },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

// Strictly guarantee at most ONE active allocation per student and ONE active occupant per bed
roomAllocationSchema.index(
  { student: 1 },
  { unique: true, partialFilterExpression: { is_active: true } }
);
roomAllocationSchema.index(
  { bed: 1 },
  { unique: true, partialFilterExpression: { is_active: true } }
);

roomAllocationSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('RoomAllocation', roomAllocationSchema);
