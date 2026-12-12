const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { maskEmail } = require('../utils/crypto');
const AuthorizedIdentity = require('../models/AuthorizedIdentity');
const AuthorizedStudent = require('../models/AuthorizedStudent');
const AuthorizedWarden = require('../models/AuthorizedWarden');
const User = require('../models/User');
const StudentProfile = require('../models/StudentProfile');
const WardenProfile = require('../models/WardenProfile');
const { ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES, OTP_PURPOSES, GENDERS, HOSTEL_CATEGORIES } = require('../constants/statuses');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const { issueOtpChallenge, verifyOtpChallenge, consumeVerificationToken } = require('../services/otp.service');
const { syncStudentInitialAllocation, resolveCategoryFromEligibility } = require('../services/allocationSync.service');
const { resolveHostelsFromInputs } = require('../services/wardenSync.service');
const { sendEmail } = require('../services/email.service');
const { logAudit } = require('../services/audit.service');

async function findOrMirrorIdentity(institutionId) {
  const cleanId = String(institutionId || '').trim().toUpperCase();
  let identity = await AuthorizedIdentity.findOne({ institution_id: cleanId });
  if (identity) return identity;

  const student = await AuthorizedStudent.findOne({ registration_number: cleanId });
  if (student) {
    identity = await AuthorizedIdentity.create({
      institution_id: student.registration_number,
      full_name: student.full_name || student.registration_number,
      trusted_email: student.email,
      role: ROLES.STUDENT,
      gender: student.gender,
      eligibility_classification: student.approved_eligibility,
      department: student.department,
      year_of_study: student.year_of_study,
      initial_hostel_code: student.initial_hostel_code,
      initial_room: student.initial_room,
      initial_bed: student.initial_bed,
      account_status:
        student.authorization_status === 'ACTIVE'
          ? student.is_registered
            ? ACCOUNT_STATUSES.ACTIVE
            : ACCOUNT_STATUSES.INVITED
          : student.authorization_status,
    });
    return identity;
  }

  const warden = await AuthorizedWarden.findOne({ warden_id: cleanId }).populate('assigned_hostels');
  if (warden) {
    identity = await AuthorizedIdentity.create({
      institution_id: warden.warden_id,
      full_name: warden.full_name || warden.warden_id,
      trusted_email: warden.email,
      role: warden.role || ROLES.WARDEN,
      phone: warden.phone || '',
      assigned_hostel_ids: (warden.assigned_hostels || []).map((h) => h.code),
      account_status:
        warden.authorization_status === 'ACTIVE'
          ? warden.is_registered
            ? ACCOUNT_STATUSES.ACTIVE
            : ACCOUNT_STATUSES.INVITED
          : warden.authorization_status,
    });
    return identity;
  }

  return null;
}

const requestActivationOtp = asyncHandler(async (req, res) => {
  const cleanId = req.body.institution_id.trim().toUpperCase();
  const cleanEmail = req.body.email.trim().toLowerCase();

  const identity = await findOrMirrorIdentity(cleanId);
  if (!identity) {
    throw new ApiError(404, `No pre-authorized institutional identity found for ID '${cleanId}'.`, {
      institution_id: [`Identity '${cleanId}' is not pre-authorized.`],
    });
  }

  if (identity.trusted_email.toLowerCase() !== cleanEmail) {
    throw new ApiError(400, 'Provided email does not match official university institutional email.', {
      email: ['Email does not match institutional roster record.'],
    });
  }

  if (identity.account_status === ACCOUNT_STATUSES.SUSPENDED) {
    throw new ApiError(403, 'This institutional identity is currently suspended.');
  }
  if (identity.account_status === ACCOUNT_STATUSES.REVOKED) {
    throw new ApiError(403, 'This institutional identity has been revoked.');
  }
  if (identity.account_status === ACCOUNT_STATUSES.ACTIVE) {
    throw new ApiError(400, 'This account is already active. Please sign in using your password.');
  }

  const { expires_in_seconds, cooldown_seconds } = await issueOtpChallenge({
    purpose: OTP_PURPOSES.ACCOUNT_ACTIVATION,
    identifier: cleanId,
    email: identity.trusted_email,
    fullName: identity.full_name,
    purposeLabel: 'Account Activation',
  });

  if (identity.account_status === ACCOUNT_STATUSES.INVITED) {
    identity.account_status = ACCOUNT_STATUSES.PENDING_VERIFICATION;
    await identity.save();
  }

  await logAudit({
    action: AUDIT_ACTIONS.ACTIVATION_OTP_REQUESTED,
    targetType: 'AuthorizedIdentity',
    targetId: identity._id,
    actorEmail: identity.trusted_email,
    description: `Activation OTP sent for ${identity.institution_id} (${identity.role})`,
    req,
  });

  return res.status(200).json({
    detail: `Verification OTP dispatched to ${maskEmail(identity.trusted_email)}.`,
    masked_email: maskEmail(identity.trusted_email),
    role: identity.role,
    expires_in_seconds,
    cooldown_seconds,
  });
});

const verifyActivationOtp = asyncHandler(async (req, res) => {
  const cleanId = req.body.identifier.trim().toUpperCase();
  const { otp } = req.body;

  // Support identifier passed as email as well
  let lookupId = cleanId;
  if (cleanId.includes('@')) {
    const byEmail = await AuthorizedIdentity.findOne({ trusted_email: cleanId.toLowerCase() });
    if (byEmail) lookupId = byEmail.institution_id;
  }

  const { verification_token, expires_in_seconds } = await verifyOtpChallenge({
    purpose: OTP_PURPOSES.ACCOUNT_ACTIVATION,
    identifier: lookupId,
    otp,
  });

  return res.status(200).json({
    detail: 'Verification code confirmed. Proceed to set your password.',
    verification_token,
    identifier: lookupId,
    expires_in_seconds,
  });
});

const setActivationPassword = asyncHandler(async (req, res) => {
  const rawIdentifier = req.body.identifier.trim();
  let lookupId = rawIdentifier.toUpperCase();
  if (rawIdentifier.includes('@')) {
    const byEmail = await AuthorizedIdentity.findOne({ trusted_email: rawIdentifier.toLowerCase() });
    if (byEmail) lookupId = byEmail.institution_id;
  }

  const identity = await findOrMirrorIdentity(lookupId);
  if (!identity) {
    throw new ApiError(404, 'Pre-authorized institutional identity not found.');
  }
  if ([ACCOUNT_STATUSES.SUSPENDED, ACCOUNT_STATUSES.REVOKED].includes(identity.account_status)) {
    throw new ApiError(403, `Account cannot be activated while ${identity.account_status}.`);
  }

  await consumeVerificationToken({
    purpose: OTP_PURPOSES.ACCOUNT_ACTIVATION,
    identifier: identity.institution_id,
    verificationToken: req.body.verification_token,
  });

  const nameParts = (identity.full_name || '').trim().split(/\s+/);
  const firstName = nameParts[0] || identity.institution_id;
  const lastName = nameParts.slice(1).join(' ');

  let user = await User.findOne({ email: identity.trusted_email.toLowerCase() }).select('+password');
  if (!user) {
    user = new User({
      username: identity.institution_id,
      email: identity.trusted_email.toLowerCase(),
      first_name: firstName,
      last_name: lastName,
      role: identity.role,
      phone: identity.phone || '',
      registration_number: identity.role === ROLES.STUDENT ? identity.institution_id : null,
      account_status: ACCOUNT_STATUSES.ACTIVE,
      is_verified_student: identity.role === ROLES.STUDENT,
      is_active: true,
      is_staff: [ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN].includes(identity.role),
      otp_verified_at: new Date(),
    });
  } else {
    user.role = identity.role;
    user.account_status = ACCOUNT_STATUSES.ACTIVE;
    user.is_active = true;
    user.otp_verified_at = new Date();
  }
  user.password = req.body.password;
  await user.save();

  if (identity.role === ROLES.STUDENT) {
    const gender = identity.gender || GENDERS.MALE;
    const category = resolveCategoryFromEligibility(identity.eligibility_classification, gender);
    await StudentProfile.findOneAndUpdate(
      { user: user._id },
      {
        $set: {
          roll_number: identity.institution_id,
          gender,
          hostel_category: category,
          department: identity.department || '',
          year_of_study: identity.year_of_study || 1,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );

    if (identity.initial_hostel_code && identity.initial_room) {
      await syncStudentInitialAllocation({
        user,
        hostelCode: identity.initial_hostel_code,
        roomNumber: identity.initial_room,
        bedNumber: identity.initial_bed || 'A',
        category,
      });
    }

    await AuthorizedStudent.updateOne(
      { registration_number: identity.institution_id },
      { $set: { is_registered: true, registered_user: user._id } }
    );
  } else if ([ROLES.WARDEN, ROLES.CHIEF_WARDEN].includes(identity.role)) {
    const hostels = await resolveHostelsFromInputs(identity.assigned_hostel_ids || []);
    const hostelIds = hostels.map((h) => h._id);
    await WardenProfile.findOneAndUpdate(
      { user: user._id },
      {
        $set: {
          employee_id: identity.institution_id,
          assigned_hostels: hostelIds,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );

    await AuthorizedWarden.updateOne(
      { warden_id: identity.institution_id },
      { $set: { is_registered: true, registered_user: user._id } }
    );
  }

  identity.account_status = ACCOUNT_STATUSES.ACTIVE;
  identity.user = user._id;
  await identity.save();

  await sendEmail({
    to: identity.trusted_email,
    subject: 'RoomSwap Account Activated',
    text: `Hello ${identity.full_name},\n\nYour RoomSwap account (${identity.institution_id}) has been activated with role ${identity.role}. You may now sign in cleanly.`,
  });

  await logAudit({
    actor: user,
    action: AUDIT_ACTIONS.ACTIVATION_COMPLETED,
    targetType: 'AuthorizedIdentity',
    targetId: identity._id,
    description: `Account activated via OTP for ${identity.institution_id} (${identity.role})`,
    req,
  });

  return res.status(200).json({
    detail: 'Account activated successfully.',
    role: identity.role,
    institution_id: identity.institution_id,
    email: identity.trusted_email,
  });
});

module.exports = {
  requestActivationOtp,
  verifyActivationOtp,
  setActivationPassword,
};
