const mongoose = require('mongoose');
const { ROLE_VALUES, ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES, GENDERS, HOSTEL_CATEGORIES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const authorizedIdentitySchema = new mongoose.Schema(
  {
    institution_id: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
      unique: true,
    },
    full_name: { type: String, trim: true, required: true },
    trusted_email: {
      type: String,
      trim: true,
      lowercase: true,
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: ROLE_VALUES,
      default: ROLES.STUDENT,
      index: true,
    },
    gender: {
      type: String,
      enum: [...Object.values(GENDERS), ''],
      default: GENDERS.MALE,
    },
    eligibility_classification: {
      type: String,
      enum: [...Object.values(HOSTEL_CATEGORIES), ''],
      default: '',
    },
    department: { type: String, trim: true, default: '' },
    year_of_study: { type: Number, default: 1, min: 1, max: 6 },
    phone: { type: String, trim: true, default: '' },
    initial_hostel_code: { type: String, trim: true, uppercase: true, default: '' },
    initial_room: { type: String, trim: true, default: '' },
    initial_bed: { type: String, trim: true, uppercase: true, default: '' },
    assigned_hostel_ids: [{ type: String, trim: true }],
    permissions: [{ type: String, trim: true }],
    account_status: {
      type: String,
      enum: Object.values(ACCOUNT_STATUSES),
      default: ACCOUNT_STATUSES.INVITED,
      index: true,
    },
    otp_hash: { type: String, default: '' },
    otp_expires_at: { type: Date, default: null },
    otp_attempts: { type: Number, default: 0 },
    last_otp_sent_at: { type: Date, default: null },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    created_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

authorizedIdentitySchema.plugin(toJsonPlugin, { hide: ['otp_hash'] });

module.exports = mongoose.model('AuthorizedIdentity', authorizedIdentitySchema);
