const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { maskEmail, generateVerificationToken } = require('../utils/crypto');
const { OTP_PURPOSES, ACCOUNT_STATUSES } = require('../constants/statuses');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const { resolveUserByIdentifier } = require('../services/auth.service');
const { issueOtpChallenge, verifyOtpChallenge, consumeVerificationToken } = require('../services/otp.service');
const { sendEmail } = require('../services/email.service');
const { logAudit } = require('../services/audit.service');
const OtpChallenge = require('../models/OtpChallenge');
const User = require('../models/User');
const { isStrongPassword } = require('../validators/auth.validator');

const requestResetOtp = asyncHandler(async (req, res) => {
  const user = await resolveUserByIdentifier(req.body.identifier);
  if (!user) {
    throw new ApiError(404, 'No account found with that Registration Number, Staff ID, or Email.');
  }
  if ([ACCOUNT_STATUSES.SUSPENDED, ACCOUNT_STATUSES.REVOKED].includes(user.account_status)) {
    throw new ApiError(403, `Password reset is unavailable while account is ${user.account_status}.`);
  }

  const identifierKey = user.registration_number || user.username || user.email;
  const { expires_in_seconds } = await issueOtpChallenge({
    purpose: OTP_PURPOSES.PASSWORD_RESET,
    identifier: identifierKey,
    email: user.email,
    fullName: `${user.first_name || ''} ${user.last_name || ''}`.trim(),
    purposeLabel: 'Password Reset',
  });

  await logAudit({
    actor: user,
    action: AUDIT_ACTIONS.PASSWORD_RESET_OTP_REQUESTED,
    targetType: 'User',
    targetId: user._id,
    description: `Password reset OTP dispatched for ${user.email}`,
    req,
  });

  return res.status(200).json({
    detail: `Verification code sent to ${maskEmail(user.email)}.`,
    email_hint: maskEmail(user.email),
    expires_in_seconds,
  });
});

const verifyResetOtp = asyncHandler(async (req, res) => {
  const user = await resolveUserByIdentifier(req.body.identifier);
  if (!user) {
    throw new ApiError(404, 'Account not found.');
  }
  const identifierKey = user.registration_number || user.username || user.email;
  const { verification_token, expires_in_seconds } = await verifyOtpChallenge({
    purpose: OTP_PURPOSES.PASSWORD_RESET,
    identifier: identifierKey,
    otp: req.body.otp,
  });

  return res.status(200).json({
    detail: 'Reset code verified.',
    verification_token,
    expires_in_seconds,
  });
});

const completePasswordReset = asyncHandler(async (req, res) => {
  const user = await resolveUserByIdentifier(req.body.identifier);
  if (!user) {
    throw new ApiError(404, 'Account not found.');
  }

  const identifierKey = user.registration_number || user.username || user.email;
  await consumeVerificationToken({
    purpose: OTP_PURPOSES.PASSWORD_RESET,
    identifier: identifierKey,
    verificationToken: req.body.verification_token,
  });

  user.password = req.body.new_password;
  user.session_version = (user.session_version || 1) + 1;
  user.account_status = ACCOUNT_STATUSES.ACTIVE;
  user.is_active = true;
  await user.save();

  await logAudit({
    actor: user,
    action: AUDIT_ACTIONS.PASSWORD_RESET_COMPLETED,
    targetType: 'User',
    targetId: user._id,
    description: `Password reset completed and sessions invalidated for ${user.email}`,
    req,
  });

  return res.status(200).json({
    detail: 'Password reset successfully. All active sessions have been rotated.',
  });
});

// Compatibility link-based password reset endpoints
const requestResetLink = asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!email) {
    throw new ApiError(400, 'Email is required.');
  }
  const user = await User.findOne({ email });
  if (user) {
    const token = generateVerificationToken();
    await OtpChallenge.create({
      purpose: OTP_PURPOSES.PASSWORD_RESET,
      identifier: String(user._id),
      email: user.email,
      code_hash: token,
      verification_token: token,
      expires_at: new Date(Date.now() + 15 * 60 * 1000),
      verification_expires_at: new Date(Date.now() + 15 * 60 * 1000),
      is_used: false,
    });
    await sendEmail({
      to: user.email,
      subject: 'RoomSwap Password Reset Request',
      text: `Use your verification token to complete password reset for ${user.email}.`,
    });
  }
  return res.status(200).json({
    detail: 'If an account matches that email, a password reset instruction has been sent.',
  });
});

const confirmResetLink = asyncHandler(async (req, res) => {
  const { token, new_password } = req.body || {};
  if (!token || !isStrongPassword(new_password, 8)) {
    throw new ApiError(400, 'Valid reset token and strong password (min 8 chars) are required.');
  }
  const challenge = await OtpChallenge.findOne({
    purpose: OTP_PURPOSES.PASSWORD_RESET,
    verification_token: token,
    is_used: false,
  });
  if (!challenge || !challenge.verification_expires_at || challenge.verification_expires_at.getTime() < Date.now()) {
    throw new ApiError(400, 'Invalid or expired reset link token.');
  }
  const user = await User.findById(challenge.identifier).select('+password');
  if (!user) {
    throw new ApiError(404, 'User not found.');
  }
  challenge.is_used = true;
  await challenge.save();

  user.password = new_password;
  user.session_version = (user.session_version || 1) + 1;
  await user.save();

  return res.status(200).json({ detail: 'Password reset successfully.' });
});

module.exports = {
  requestResetOtp,
  verifyResetOtp,
  completePasswordReset,
  requestResetLink,
  confirmResetLink,
};
