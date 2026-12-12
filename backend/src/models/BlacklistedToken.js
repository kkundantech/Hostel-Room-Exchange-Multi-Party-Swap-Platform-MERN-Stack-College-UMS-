const mongoose = require('mongoose');

const blacklistedTokenSchema = new mongoose.Schema(
  {
    jti: { type: String, required: true, unique: true },
    token_hash: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    expires_at: { type: Date, required: true },
  },
  {
    timestamps: { createdAt: 'blacklisted_at', updatedAt: false },
  }
);

blacklistedTokenSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('BlacklistedToken', blacklistedTokenSchema);
