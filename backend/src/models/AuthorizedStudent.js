const mongoose = require('mongoose');
const { AUTHORIZATION_STATUSES, GENDERS, HOSTEL_CATEGORIES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const authorizedStudentSchema = new mongoose.Schema(
  {
    registration_number: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
      unique: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      required: true,
      unique: true,
    },
    full_name: { type: String, trim: true, default: '' },
    gender: {
      type: String,
      enum: Object.values(GENDERS),
      default: GENDERS.MALE,
    },
    approved_eligibility: {
      type: String,
      enum: Object.values(HOSTEL_CATEGORIES),
      default: HOSTEL_CATEGORIES.BOYS,
    },
    department: { type: String, trim: true, default: '' },
    year_of_study: { type: Number, default: 1, min: 1, max: 6 },
    contact_number: { type: String, trim: true, default: '' },
    initial_hostel_code: { type: String, trim: true, uppercase: true, default: '' },
    initial_room: { type: String, trim: true, default: '' },
    initial_bed: { type: String, trim: true, uppercase: true, default: '' },
    authorization_status: {
      type: String,
      enum: Object.values(AUTHORIZATION_STATUSES),
      default: AUTHORIZATION_STATUSES.ACTIVE,
      index: true,
    },
    is_registered: { type: Boolean, default: false, index: true },
    registered_user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    authorized_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

authorizedStudentSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('AuthorizedStudent', authorizedStudentSchema);
