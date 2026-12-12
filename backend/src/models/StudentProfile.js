const mongoose = require('mongoose');
const { GENDERS, HOSTEL_CATEGORIES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const studentProfileSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    roll_number: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
      unique: true,
    },
    gender: {
      type: String,
      enum: Object.values(GENDERS),
      default: GENDERS.MALE,
    },
    hostel_category: {
      type: String,
      enum: Object.values(HOSTEL_CATEGORIES),
      default: HOSTEL_CATEGORIES.BOYS,
    },
    department: { type: String, trim: true, default: '' },
    year_of_study: { type: Number, default: 1, min: 1, max: 6 },
    fee_clearance: { type: Boolean, default: true },
    has_disciplinary_hold: { type: Boolean, default: false },
    last_exchange_at: { type: Date, default: null },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

studentProfileSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('StudentProfile', studentProfileSchema);
