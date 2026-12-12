const mongoose = require('mongoose');
const { BLOCK_GENDER_RESTRICTIONS } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const hostelBlockSchema = new mongoose.Schema(
  {
    hostel: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Hostel',
      required: true,
    },
    name: { type: String, trim: true, required: true },
    floor_count: { type: Number, default: 4, min: 1 },
    gender_restriction: {
      type: String,
      enum: Object.values(BLOCK_GENDER_RESTRICTIONS),
      default: BLOCK_GENDER_RESTRICTIONS.BOYS,
    },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

hostelBlockSchema.index({ hostel: 1, name: 1 }, { unique: true });
hostelBlockSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('HostelBlock', hostelBlockSchema);
