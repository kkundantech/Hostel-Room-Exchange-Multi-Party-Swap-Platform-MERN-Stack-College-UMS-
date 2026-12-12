const env = require('../config/env');
const ApiError = require('../utils/apiError');
const OtpChallenge = require('../models/OtpChallenge');
const {
  generateOtpCode,
  hmacOtp,
  generateVerificationToken,
  safeTimingEqual,
} = require('../utils/crypto');
const { sendOtpEmail } = require('./email.service');

async function issueOtpChallenge({
  purpose,
  identifier,
  email,
  fullName = '',
  purposeLabel = 'Account Verification',
  enforceCooldown = true,
}) {
  const cleanId = String(identifier).trim().toUpperCase();
  const cleanEmail = String(email).trim().toLowerCase();
  const now = new Date();

  if (enforceCooldown && env.otpCooldownSeconds > 0) {
    const recent = await OtpChallenge.findOne({
      purpose,
      identifier: cleanId,
      is_used: false,
      last_sent_at: { $gt: new Date(now.getTime() - env.otpCooldownSeconds * 1000) },
    }).sort({ created_at: -1 });

    if (recent) {
      const waitSeconds = Math.max(
        1,
        Math.ceil((recent.last_sent_at.getTime() + env.otpCooldownSeconds * 1000 - now.getTime()) / 1000)
      );
      throw new ApiError(
        429,
        `Please wait ${waitSeconds} seconds before requesting a new verification code.`
      );
    }
  }

  // Invalidate prior unused OTP challenges for same purpose & identifier
  await OtpChallenge.updateMany(
    { purpose, identifier: cleanId, is_used: false },
    { $set: { is_used: true } }
  );

  const otp = generateOtpCode();
  const expiresAt = new Date(now.getTime() + env.otpExpiryMinutes * 60 * 1000);

  const challenge = await OtpChallenge.create({
    purpose,
    identifier: cleanId,
    email: cleanEmail,
    code_hash: hmacOtp(purpose, cleanId, otp),
    expires_at: expiresAt,
    attempt_count: 0,
    max_attempts: env.otpMaxAttempts,
    is_used: false,
    last_sent_at: now,
  });

  await sendOtpEmail({
    to: cleanEmail,
    fullName,
    otp,
    purposeLabel,
    expiresMinutes: env.otpExpiryMinutes,
  });

  return {
    challenge,
    expires_in_seconds: env.otpExpiryMinutes * 60,
    cooldown_seconds: env.otpCooldownSeconds,
  };
}

async function verifyOtpChallenge({ purpose, identifier, otp }) {
  const cleanId = String(identifier).trim().toUpperCase();
  const cleanOtp = String(otp).trim();

  const challenge = await OtpChallenge.findOne({
    purpose,
    identifier: cleanId,
    is_used: false,
  }).sort({ created_at: -1 });

  if (!challenge) {
    throw new ApiError(400, 'No active verification code found. Please request a new OTP.');
  }

  if (challenge.expires_at.getTime() < Date.now()) {
    challenge.is_used = true;
    await challenge.save();
    throw new ApiError(400, 'Verification code has expired. Please request a new OTP.');
  }

  if (challenge.attempt_count >= challenge.max_attempts) {
    challenge.is_used = true;
    await challenge.save();
    throw new ApiError(400, 'Maximum OTP verification attempts exceeded. Please request a new OTP.');
  }

  const expectedHash = hmacOtp(purpose, cleanId, cleanOtp);
  if (!safeTimingEqual(challenge.code_hash, expectedHash)) {
    challenge.attempt_count += 1;
    if (challenge.attempt_count >= challenge.max_attempts) {
      challenge.is_used = true;
    }
    await challenge.save();
    const remaining = Math.max(0, challenge.max_attempts - challenge.attempt_count);
    throw new ApiError(
      400,
      remaining > 0
        ? `Invalid verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
        : 'Maximum OTP verification attempts exceeded. Please request a new OTP.'
    );
  }

  const verificationToken = generateVerificationToken();
  challenge.verification_token = verificationToken;
  challenge.verification_expires_at = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes to finish password setup
  await challenge.save();

  return {
    challenge,
    verification_token: verificationToken,
    expires_in_seconds: 600,
  };
}

async function consumeVerificationToken({ purpose, identifier, verificationToken }) {
  const cleanId = String(identifier).trim().toUpperCase();
  const cleanToken = String(verificationToken || '').trim();

  if (!cleanToken) {
    throw new ApiError(400, 'Verification token is required.');
  }

  const challenge = await OtpChallenge.findOne({
    purpose,
    identifier: cleanId,
    is_used: false,
    verification_token: cleanToken,
  }).sort({ created_at: -1 });

  if (!challenge || !challenge.verification_expires_at || challenge.verification_expires_at.getTime() < Date.now()) {
    throw new ApiError(400, 'Invalid or expired verification session. Please restart OTP verification.');
  }

  challenge.is_used = true;
  await challenge.save();
  return challenge;
}

module.exports = {
  issueOtpChallenge,
  verifyOtpChallenge,
  consumeVerificationToken,
};
