const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { ROLE_VALUES, ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const BCRYPT_COST = 12;

const userSchema = new mongoose.Schema(
  {
    username: {
      type: String,
      trim: true,
      required: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      required: true,
      unique: true,
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    first_name: { type: String, trim: true, default: '' },
    last_name: { type: String, trim: true, default: '' },
    role: {
      type: String,
      enum: ROLE_VALUES,
      default: ROLES.STUDENT,
      index: true,
    },
    phone: { type: String, trim: true, default: '' },
    registration_number: {
      type: String,
      trim: true,
      uppercase: true,
      default: null,
    },
    account_status: {
      type: String,
      enum: Object.values(ACCOUNT_STATUSES),
      default: ACCOUNT_STATUSES.ACTIVE,
      index: true,
    },
    is_verified_student: { type: Boolean, default: false },
    is_active: { type: Boolean, default: true, index: true },
    is_staff: { type: Boolean, default: false },
    session_version: { type: Number, default: 1, min: 1 },
    otp_verified_at: { type: Date, default: null },
    last_login: { type: Date, default: null },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

userSchema.index({ username: 1 }, { unique: true });
userSchema.index(
  { registration_number: 1 },
  {
    unique: true,
    partialFilterExpression: {
      registration_number: { $type: 'string', $gt: '' },
    },
  }
);

userSchema.pre('save', async function hashPasswordIfChanged() {
  if (!this.isModified('password') || !this.password) {
    return;
  }
  // Avoid double-hashing already hashed bcrypt strings
  if (/^\$2[aby]\$\d{2}\$/.test(this.password)) {
    return;
  }
  const salt = await bcrypt.genSalt(BCRYPT_COST);
  this.password = await bcrypt.hash(this.password, salt);
});

userSchema.methods.comparePassword = async function comparePassword(candidate) {
  if (!candidate || !this.password) return false;
  return bcrypt.compare(String(candidate), this.password);
};

userSchema.methods.setRawPassword = function setRawPassword(rawPassword) {
  this.password = rawPassword;
};

userSchema.virtual('full_name').get(function getFullName() {
  const joined = `${this.first_name || ''} ${this.last_name || ''}`.trim();
  return joined || this.email;
});

userSchema.plugin(toJsonPlugin, { hide: ['password'] });

module.exports = mongoose.model('User', userSchema);
