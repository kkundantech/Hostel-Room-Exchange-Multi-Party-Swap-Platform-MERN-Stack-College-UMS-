const env = require('../config/env');
const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const User = require('../models/User');
const StudentProfile = require('../models/StudentProfile');
const { ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES, HOSTEL_CATEGORIES, GENDERS } = require('../constants/statuses');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const {
  resolveUserByIdentifier,
  signJwtTokens,
  blacklistJwtToken,
  refreshAccessToken,
  serializeUserProfile,
} = require('../services/auth.service');
const { logAudit } = require('../services/audit.service');
const { isStrongPassword } = require('../validators/auth.validator');

function setAccessCookie(res, token) {
  res.cookie('access_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    maxAge: 12 * 60 * 60 * 1000,
  });
}

const login = asyncHandler(async (req, res) => {
  const { identifier, email, username, registration_number, password, portal } = req.body;
  const rawIdentifier = identifier || email || username || registration_number;

  const user = await resolveUserByIdentifier(rawIdentifier);
  if (!user) {
    throw new ApiError(401, 'No active account found with those credentials.');
  }

  const valid = await user.comparePassword(password);
  if (!valid) {
    throw new ApiError(401, 'Invalid credentials. Please check your password.');
  }

  if (user.account_status === ACCOUNT_STATUSES.INVITED || user.account_status === ACCOUNT_STATUSES.PENDING_VERIFICATION) {
    throw new ApiError(403, 'Your account has not been activated yet. Please complete OTP activation first.');
  }
  if (user.account_status === ACCOUNT_STATUSES.SUSPENDED) {
    throw new ApiError(403, 'Your account has been suspended by administration.');
  }
  if (user.account_status === ACCOUNT_STATUSES.REVOKED) {
    throw new ApiError(403, 'Your account access has been permanently revoked.');
  }
  if (!user.is_active) {
    throw new ApiError(403, 'User account is currently inactive.');
  }

  if (portal) {
    const cleanPortal = portal.toUpperCase();
    if (cleanPortal === 'STUDENT' && user.role !== ROLES.STUDENT) {
      throw new ApiError(403, 'Only students can log in through the Student Portal.');
    }
    if (cleanPortal === 'WARDEN' && ![ROLES.WARDEN, ROLES.CHIEF_WARDEN].includes(user.role)) {
      throw new ApiError(403, 'Only wardens can log in through the Warden Portal.');
    }
  }

  // Transparently upgrade migrated Django pbkdf2_sha256 hashes to bcrypt on login
  if (String(user.password || '').startsWith('pbkdf2_sha256$')) {
    user.password = password;
  }
  user.last_login = new Date();
  await user.save();

  const tokens = signJwtTokens(user);
  const serializedUser = await serializeUserProfile(user);

  setAccessCookie(res, tokens.access);

  await logAudit({
    actor: user,
    action: AUDIT_ACTIONS.USER_LOGIN,
    targetType: 'User',
    targetId: user._id,
    description: `User signed in (${user.role})`,
    req,
  });

  return res.status(200).json({
    access: tokens.access,
    refresh: tokens.refresh,
    user: serializedUser,
  });
});

const refresh = asyncHandler(async (req, res) => {
  const tokens = await refreshAccessToken(req.body.refresh);
  setAccessCookie(res, tokens.access);
  return res.status(200).json(tokens);
});

const logout = asyncHandler(async (req, res) => {
  const { refresh } = req.body || {};
  if (refresh) {
    await blacklistJwtToken(refresh, env.jwtRefreshSecret);
  }
  if (req.userDoc) {
    req.userDoc.session_version = (req.userDoc.session_version || 1) + 1;
    await req.userDoc.save();
    await logAudit({
      actor: req.userDoc,
      action: AUDIT_ACTIONS.USER_LOGOUT,
      targetType: 'User',
      targetId: req.userDoc._id,
      description: 'User logged out and session rotated',
      req,
    });
  }
  res.clearCookie('access_token');
  return res.status(200).json({ detail: 'Successfully logged out.' });
});

const me = asyncHandler(async (req, res) => {
  return res.status(200).json(req.user);
});

const changePassword = asyncHandler(async (req, res) => {
  const currentPassword = req.body.current_password || req.body.old_password;
  const userWithPass = await User.findById(req.userDoc._id).select('+password');
  if (!userWithPass || !(await userWithPass.comparePassword(currentPassword))) {
    throw new ApiError(400, 'Current password is incorrect.', {
      current_password: ['Current password is incorrect.'],
    });
  }

  userWithPass.password = req.body.new_password;
  userWithPass.session_version = (userWithPass.session_version || 1) + 1;
  await userWithPass.save();

  const tokens = signJwtTokens(userWithPass);
  setAccessCookie(res, tokens.access);

  await logAudit({
    actor: userWithPass,
    action: AUDIT_ACTIONS.PASSWORD_CHANGED,
    targetType: 'User',
    targetId: userWithPass._id,
    description: 'User updated password and rotated session',
    req,
  });

  return res.status(200).json({
    detail: 'Password changed successfully.',
    access: tokens.access,
    refresh: tokens.refresh,
  });
});

// Preserved legacy open register endpoint (restricted strictly to STUDENT self-registration)
const register = asyncHandler(async (req, res) => {
  const {
    email,
    password,
    first_name = '',
    last_name = '',
    full_name = '',
    registration_number,
    roll_number,
    gender = GENDERS.MALE,
    hostel_category,
    department = '',
    year_of_study = 1,
    phone = '',
  } = req.body || {};

  if (!email || !String(email).includes('@')) {
    throw new ApiError(400, 'Valid email is required.', { email: ['Valid email is required.'] });
  }
  if (!isStrongPassword(password, 8)) {
    throw new ApiError(
      400,
      'Password must be at least 8 characters with uppercase, lowercase, and numeric characters.',
      { password: ['Weak password.'] }
    );
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const regNo = String(registration_number || roll_number || cleanEmail.split('@')[0])
    .trim()
    .toUpperCase();

  const existing = await User.findOne({
    $or: [{ email: cleanEmail }, { registration_number: regNo }, { username: regNo }],
  });
  if (existing) {
    throw new ApiError(400, 'A user with that email or registration number already exists.');
  }

  const parts = full_name ? String(full_name).trim().split(/\s+/) : [];
  const fName = first_name || parts[0] || '';
  const lName = last_name || parts.slice(1).join(' ') || '';

  const user = await User.create({
    username: regNo,
    email: cleanEmail,
    password,
    first_name: fName,
    last_name: lName,
    role: ROLES.STUDENT,
    phone,
    registration_number: regNo,
    account_status: ACCOUNT_STATUSES.ACTIVE,
    is_verified_student: true,
    is_active: true,
  });

  const resolvedCategory =
    hostel_category || (gender === GENDERS.FEMALE ? HOSTEL_CATEGORIES.GIRLS : HOSTEL_CATEGORIES.BOYS);
  await StudentProfile.create({
    user: user._id,
    roll_number: regNo,
    gender,
    hostel_category: resolvedCategory,
    department,
    year_of_study: Number(year_of_study) || 1,
  });

  const tokens = signJwtTokens(user);
  const serialized = await serializeUserProfile(user);

  await logAudit({
    actor: user,
    action: AUDIT_ACTIONS.USER_REGISTERED,
    targetType: 'User',
    targetId: user._id,
    description: `Legacy registration created student ${regNo}`,
    req,
  });

  return res.status(201).json({
    user: serialized,
    access: tokens.access,
    refresh: tokens.refresh,
  });
});

module.exports = {
  login,
  refresh,
  logout,
  me,
  changePassword,
  register,
};
