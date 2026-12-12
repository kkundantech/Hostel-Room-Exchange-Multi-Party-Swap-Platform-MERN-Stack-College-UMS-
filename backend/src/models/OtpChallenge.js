const mongoose = require('mongoose');
const { OTP_PURPOSES } = require('../constants/statuses');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const otpChallengeSchema = new mongoose.Schema(
  {
    purpose: {
      type: String,
      enum: Object.values(OTP_PURPOSES),
      required: true,
    },
    identifier: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      required: true,
    },
    code_hash: { type: String, required: true },
    expires_at: { type: Date, required: true },
    attempt_count: { type: Number, default: 0 },
    max_attempts: { type: Number, default: 5 },
    is_used: { type: Boolean, default: false },
    verification_token: { type: String, default: null },
    verification_expires_at: { type: Date, default: null },
    last_sent_at: { type: Date, default: Date.now },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

otpChallengeSchema.index({ purpose: 1, identifier: 1, created_at: -1 });
otpChallengeSchema.index(
  { verification_token: 1 },
  {
    unique: true,
    partialFilterExpression: {
      verification_token: { $type: 'string', $gt: '' },
    },
  }
);
otpChallengeSchema.index({ expires_at: 1 }, { expireAfterSeconds: 86400 });

otpChallengeSchema.plugin(toJsonPlugin, { hide: ['code_hash'] });

module.exports = mongoose.model('OtpChallenge', otpChallengeSchema);
