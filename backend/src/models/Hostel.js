const mongoose = require('mongoose');
const { HOSTEL_CATEGORIES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const hostelSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, required: true, unique: true },
    code: { type: String, trim: true, uppercase: true, required: true, unique: true },
    hostel_category: {
      type: String,
      enum: Object.values(HOSTEL_CATEGORIES),
      default: HOSTEL_CATEGORIES.BOYS,
      index: true,
    },
    total_floors: { type: Number, default: 4, min: 1 },
    description: { type: String, trim: true, default: '' },
    is_active: { type: Boolean, default: true, index: true },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

hostelSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('Hostel', hostelSchema);
