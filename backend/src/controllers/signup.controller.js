const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { maskEmail } = require('../utils/crypto');
const AuthorizedStudent = require('../models/AuthorizedStudent');
const AuthorizedWarden = require('../models/AuthorizedWarden');
const AuthorizedIdentity = require('../models/AuthorizedIdentity');
const User = require('../models/User');
const StudentProfile = require('../models/StudentProfile');
const WardenProfile = require('../models/WardenProfile');
const { ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES, OTP_PURPOSES, HOSTEL_CATEGORIES, GENDERS } = require('../constants/statuses');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const { issueOtpChallenge, verifyOtpChallenge, consumeVerificationToken } = require('../services/otp.service');
const { syncStudentInitialAllocation, resolveCategoryFromEligibility } = require('../services/allocationSync.service');
const { signJwtTokens, serializeUserProfile } = require('../services/auth.service');
const { logAudit } = require('../services/audit.service');

const studentRequestOtp = asyncHandler(async (req, res) => {
  const regNo = req.body.registration_number.trim().toUpperCase();
  const cleanEmail = req.body.email.trim().toLowerCase();
  const gender = req.body.gender || GENDERS.MALE;

  const authStudent = await AuthorizedStudent.findOne({ registration_number: regNo });
  const authIdentity = !authStudent
    ? await AuthorizedIdentity.findOne({ institution_id: regNo, role: ROLES.STUDENT })
    : null;

  const record = authStudent || authIdentity;
  if (!record) {
    throw new ApiError(404, `Registration number '${regNo}' is not pre-authorized by Hostel Administration.`, {
      registration_number: [`Registration number '${regNo}' is not pre-authorized.`],
    });
  }

  const recordEmail = (authStudent ? authStudent.email : authIdentity.trusted_email).toLowerCase();
  if (recordEmail !== cleanEmail) {
    throw new ApiError(400, 'Email does not match pre-authorized university student record.', {
      email: ['Email does not match pre-authorized university record.'],
    });
  }

  const status = authStudent ? authStudent.authorization_status : authIdentity.account_status;
  if (['SUSPENDED', 'REVOKED'].includes(status)) {
    throw new ApiError(403, `Student authorization is currently ${status}.`);
  }

  const isRegistered = authStudent ? authStudent.is_registered : status === ACCOUNT_STATUSES.ACTIVE;
  if (isRegistered) {
    throw new ApiError(400, 'Account is already registered. Please sign in or reset your password.');
  }

  const eligibility = authStudent ? authStudent.approved_eligibility : authIdentity.eligibility_classification;
  if (eligibility === HOSTEL_CATEGORIES.BOYS && gender === GENDERS.FEMALE) {
    throw new ApiError(400, 'Gender mismatch with Boys Hostel eligibility authorization.', {
      gender: ['Gender mismatch with pre-authorized BOYS hostel classification.'],
    });
  }
  if (eligibility === HOSTEL_CATEGORIES.GIRLS && gender === GENDERS.MALE) {
    throw new ApiError(400, 'Gender mismatch with Girls Hostel eligibility authorization.', {
      gender: ['Gender mismatch with pre-authorized GIRLS hostel classification.'],
    });
  }

  const { expires_in_seconds, cooldown_seconds } = await issueOtpChallenge({
    purpose: OTP_PURPOSES.STUDENT_SIGNUP,
    identifier: regNo,
    email: recordEmail,
    fullName: record.full_name,
    purposeLabel: 'Student Registration',
  });

  return res.status(200).json({
    detail: `6-digit verification code sent to ${maskEmail(recordEmail)}.`,
    email_hint: maskEmail(recordEmail),
    expires_in_seconds,
    cooldown_seconds,
  });
});

const studentVerifyOtp = asyncHandler(async (req, res) => {
  const regNo = req.body.registration_number.trim().toUpperCase();
  const { verification_token, expires_in_seconds } = await verifyOtpChallenge({
    purpose: OTP_PURPOSES.STUDENT_SIGNUP,
    identifier: regNo,
    otp: req.body.otp,
  });

  return res.status(200).json({
    detail: 'OTP verified successfully.',
    verification_token,
    expires_in_seconds,
  });
});

const studentComplete = asyncHandler(async (req, res) => {
  const regNo = req.body.registration_number.trim().toUpperCase();

  await consumeVerificationToken({
    purpose: OTP_PURPOSES.STUDENT_SIGNUP,
    identifier: regNo,
    verificationToken: req.body.verification_token,
  });

  const authStudent = await AuthorizedStudent.findOne({ registration_number: regNo });
  const authIdentity = await AuthorizedIdentity.findOne({ institution_id: regNo, role: ROLES.STUDENT });
  const record = authStudent || authIdentity;
  if (!record) {
    throw new ApiError(404, 'Pre-authorized student identity not found.');
  }

  const email = (authStudent ? authStudent.email : authIdentity.trusted_email).toLowerCase();
  const nameParts = (record.full_name || '').trim().split(/\s+/);
  const firstName = nameParts[0] || regNo;
  const lastName = nameParts.slice(1).join(' ');

  let user = await User.findOne({ email }).select('+password');
  if (!user) {
    user = new User({
      username: regNo,
      email,
      first_name: firstName,
      last_name: lastName,
      role: ROLES.STUDENT,
      registration_number: regNo,
      account_status: ACCOUNT_STATUSES.ACTIVE,
      is_verified_student: true,
      is_active: true,
      otp_verified_at: new Date(),
    });
  } else {
    user.account_status = ACCOUNT_STATUSES.ACTIVE;
    user.is_verified_student = true;
    user.is_active = true;
    user.otp_verified_at = new Date();
  }
  user.password = req.body.password;
  await user.save();

  const gender = record.gender || GENDERS.MALE;
  const eligibility = authStudent ? authStudent.approved_eligibility : authIdentity.eligibility_classification;
  const category = resolveCategoryFromEligibility(eligibility, gender);

  await StudentProfile.findOneAndUpdate(
    { user: user._id },
    {
      $set: {
        roll_number: regNo,
        gender,
        hostel_category: category,
        department: record.department || '',
        year_of_study: record.year_of_study || 1,
      },
    },
    { upsert: true, returnDocument: 'after' }
  );

  if (record.initial_hostel_code && record.initial_room) {
    await syncStudentInitialAllocation({
      user,
      hostelCode: record.initial_hostel_code,
      roomNumber: record.initial_room,
      bedNumber: record.initial_bed || 'A',
      category,
    });
  }

  if (authStudent) {
    authStudent.is_registered = true;
    authStudent.registered_user = user._id;
    await authStudent.save();
  }
  if (authIdentity) {
    authIdentity.account_status = ACCOUNT_STATUSES.ACTIVE;
    authIdentity.user = user._id;
    await authIdentity.save();
  }

  const tokens = signJwtTokens(user);
  const serialized = await serializeUserProfile(user);

  await logAudit({
    actor: user,
    action: AUDIT_ACTIONS.USER_REGISTERED,
    targetType: 'User',
    targetId: user._id,
    description: `Student completed OTP registration (${regNo})`,
    req,
  });

  return res.status(201).json({
    detail: 'Student registration completed successfully.',
    user: serialized,
    access: tokens.access,
    refresh: tokens.refresh,
    redirect_url: '/student',
  });
});

const wardenRequestOtp = asyncHandler(async (req, res) => {
  const wardenId = req.body.warden_id.trim().toUpperCase();
  const cleanEmail = req.body.email.trim().toLowerCase();

  const authWarden = await AuthorizedWarden.findOne({ warden_id: wardenId });
  const authIdentity = !authWarden
    ? await AuthorizedIdentity.findOne({
        institution_id: wardenId,
        role: { $in: [ROLES.WARDEN, ROLES.CHIEF_WARDEN] },
      })
    : null;

  const record = authWarden || authIdentity;
  if (!record) {
    throw new ApiError(404, `Warden ID '${wardenId}' is not pre-authorized by Hostel Administration.`, {
      warden_id: [`Warden ID '${wardenId}' is not pre-authorized.`],
    });
  }

  const recordEmail = (authWarden ? authWarden.email : authIdentity.trusted_email).toLowerCase();
  if (recordEmail !== cleanEmail) {
    throw new ApiError(400, 'Email does not match pre-authorized warden email.', {
      email: ['Email does not match pre-authorized warden record.'],
    });
  }

  const status = authWarden ? authWarden.authorization_status : authIdentity.account_status;
  if (['SUSPENDED', 'REVOKED'].includes(status)) {
    throw new ApiError(403, `Warden authorization is currently ${status}.`);
  }

  const isRegistered = authWarden ? authWarden.is_registered : status === ACCOUNT_STATUSES.ACTIVE;
  if (isRegistered) {
    throw new ApiError(400, 'Warden account is already registered. Please sign in.');
  }

  const { expires_in_seconds, cooldown_seconds } = await issueOtpChallenge({
    purpose: OTP_PURPOSES.WARDEN_SIGNUP,
    identifier: wardenId,
    email: recordEmail,
    fullName: record.full_name,
    purposeLabel: 'Warden Registration',
  });

  return res.status(200).json({
    detail: `6-digit verification code sent to ${maskEmail(recordEmail)}.`,
    email_hint: maskEmail(recordEmail),
    expires_in_seconds,
    cooldown_seconds,
  });
});

const wardenVerifyOtp = asyncHandler(async (req, res) => {
  const wardenId = req.body.warden_id.trim().toUpperCase();
  const { verification_token, expires_in_seconds } = await verifyOtpChallenge({
    purpose: OTP_PURPOSES.WARDEN_SIGNUP,
    identifier: wardenId,
    otp: req.body.otp,
  });

  return res.status(200).json({
    detail: 'Warden OTP verified successfully.',
    verification_token,
    expires_in_seconds,
  });
});

const wardenComplete = asyncHandler(async (req, res) => {
  const wardenId = req.body.warden_id.trim().toUpperCase();

  await consumeVerificationToken({
    purpose: OTP_PURPOSES.WARDEN_SIGNUP,
    identifier: wardenId,
    verificationToken: req.body.verification_token,
  });

  const authWarden = await AuthorizedWarden.findOne({ warden_id: wardenId });
  const authIdentity = await AuthorizedIdentity.findOne({
    institution_id: wardenId,
    role: { $in: [ROLES.WARDEN, ROLES.CHIEF_WARDEN] },
  });
  const record = authWarden || authIdentity;
  if (!record) {
    throw new ApiError(404, 'Pre-authorized warden identity not found.');
  }

  const email = (authWarden ? authWarden.email : authIdentity.trusted_email).toLowerCase();
  const role = record.role || ROLES.WARDEN;
  const nameParts = (record.full_name || '').trim().split(/\s+/);
  const firstName = nameParts[0] || wardenId;
  const lastName = nameParts.slice(1).join(' ');

  let user = await User.findOne({ email }).select('+password');
  if (!user) {
    user = new User({
      username: wardenId,
      email,
      first_name: firstName,
      last_name: lastName,
      role,
      phone: record.phone || '',
      registration_number: null,
      account_status: ACCOUNT_STATUSES.ACTIVE,
      is_active: true,
      otp_verified_at: new Date(),
    });
  } else {
    user.role = role;
    user.account_status = ACCOUNT_STATUSES.ACTIVE;
    user.is_active = true;
    user.otp_verified_at = new Date();
  }
  user.password = req.body.password;
  await user.save();

  const assignedHostels = authWarden ? authWarden.assigned_hostels : [];
  await WardenProfile.findOneAndUpdate(
    { user: user._id },
    {
      $set: {
        employee_id: wardenId,
        assigned_hostels: assignedHostels,
      },
    },
    { upsert: true, returnDocument: 'after' }
  );

  if (authWarden) {
    authWarden.is_registered = true;
    authWarden.registered_user = user._id;
    await authWarden.save();
  }
  if (authIdentity) {
    authIdentity.account_status = ACCOUNT_STATUSES.ACTIVE;
    authIdentity.user = user._id;
    await authIdentity.save();
  }

  const tokens = signJwtTokens(user);
  const serialized = await serializeUserProfile(user);

  await logAudit({
    actor: user,
    action: AUDIT_ACTIONS.USER_REGISTERED,
    targetType: 'User',
    targetId: user._id,
    description: `Warden completed OTP registration (${wardenId})`,
    req,
  });

  return res.status(201).json({
    detail: 'Warden registration completed successfully.',
    user: serialized,
    access: tokens.access,
    refresh: tokens.refresh,
    redirect_url: '/warden',
  });
});

module.exports = {
  studentRequestOtp,
  studentVerifyOtp,
  studentComplete,
  wardenRequestOtp,
  wardenVerifyOtp,
  wardenComplete,
};
