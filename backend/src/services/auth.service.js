const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const env = require('../config/env');
const ApiError = require('../utils/apiError');
const { hashToken } = require('../utils/crypto');
const User = require('../models/User');
const StudentProfile = require('../models/StudentProfile');
const WardenProfile = require('../models/WardenProfile');
const BlacklistedToken = require('../models/BlacklistedToken');
const { ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES } = require('../constants/statuses');

function signJwtTokens(user) {
  const jtiAccess = crypto.randomUUID();
  const jtiRefresh = crypto.randomUUID();
  const basePayload = {
    user_id: user.id || String(user._id),
    email: user.email,
    role: user.role,
    session_version: user.session_version || 1,
  };

  const access = jwt.sign(
    { ...basePayload, token_type: 'access', jti: jtiAccess },
    env.jwtAccessSecret,
    { expiresIn: env.jwtAccessExpiresIn }
  );

  const refresh = jwt.sign(
    { ...basePayload, token_type: 'refresh', jti: jtiRefresh },
    env.jwtRefreshSecret,
    { expiresIn: env.jwtRefreshExpiresIn }
  );

  return { access, refresh };
}

async function blacklistJwtToken(rawToken, secret = env.jwtRefreshSecret) {
  if (!rawToken) return;
  try {
    const decoded = jwt.verify(rawToken, secret, { ignoreExpiration: false });
    const jti = decoded.jti || hashToken(rawToken);
    const expiresAt = decoded.exp ? new Date(decoded.exp * 1000) : new Date(Date.now() + 7 * 86400000);
    await BlacklistedToken.updateOne(
      { jti },
      {
        $setOnInsert: {
          jti,
          token_hash: hashToken(rawToken),
          user: decoded.user_id || null,
          expires_at: expiresAt,
        },
      },
      { upsert: true }
    );
  } catch (err) {
    // Ignore already invalid/expired tokens during logout
  }
}

async function serializeUserProfile(userDoc) {
  const user = typeof userDoc.toJSON === 'function' ? userDoc.toJSON() : { ...userDoc };
  user.id = String(user.id || user._id);

  const fullName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email;
  user.full_name = fullName;

  if (user.role === ROLES.STUDENT) {
    const profile = await StudentProfile.findOne({ user: user.id });
    if (profile) {
      user.student_profile = profile.toJSON();
      if (!user.registration_number) {
        user.registration_number = profile.roll_number;
      }
    }
  } else if (user.role === ROLES.WARDEN || user.role === ROLES.CHIEF_WARDEN) {
    const profile = await WardenProfile.findOne({ user: user.id }).populate('assigned_hostels');
    if (profile) {
      const serialized = profile.toJSON();
      user.warden_profile = {
        ...serialized,
        assigned_hostels: (profile.assigned_hostels || []).map((h) => h.toJSON()),
      };
      user.assigned_hostels = user.warden_profile.assigned_hostels;
    } else {
      user.assigned_hostels = [];
    }
  }

  return user;
}

async function validateActiveUserFromPayload(payload, rawToken = '') {
  if (!payload || !payload.user_id) {
    throw new ApiError(401, 'Invalid authentication token payload.');
  }

  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    const blacklisted = await BlacklistedToken.findOne({
      $or: [{ jti: payload.jti || '' }, { token_hash: tokenHash }],
    });
    if (blacklisted) {
      throw new ApiError(401, 'Token has been revoked. Please sign in again.');
    }
  }

  const user = await User.findById(payload.user_id);
  if (!user) {
    throw new ApiError(401, 'User account associated with token no longer exists.');
  }
  if (!user.is_active) {
    throw new ApiError(401, 'User account is inactive.');
  }
  if (user.account_status !== ACCOUNT_STATUSES.ACTIVE) {
    throw new ApiError(401, `Account is currently ${user.account_status}. Access denied.`);
  }
  if (Number(payload.session_version || 1) !== Number(user.session_version || 1)) {
    throw new ApiError(401, 'Session has been invalidated. Please sign in again.');
  }

  return user;
}

async function refreshAccessToken(rawRefreshToken) {
  if (!rawRefreshToken) {
    throw new ApiError(400, 'Refresh token is required.');
  }

  let decoded;
  try {
    decoded = jwt.verify(rawRefreshToken, env.jwtRefreshSecret);
  } catch (err) {
    throw new ApiError(401, err.name === 'TokenExpiredError' ? 'Refresh token has expired.' : 'Invalid refresh token.');
  }

  if (decoded.token_type !== 'refresh') {
    throw new ApiError(401, 'Invalid token type for refresh.');
  }

  const user = await validateActiveUserFromPayload(decoded, rawRefreshToken);
  await blacklistJwtToken(rawRefreshToken, env.jwtRefreshSecret);
  const tokens = signJwtTokens(user);
  return tokens;
}

async function resolveUserByIdentifier(identifier) {
  const clean = String(identifier || '').trim();
  if (!clean) return null;

  const upper = clean.toUpperCase();
  const lower = clean.toLowerCase();

  let user = await User.findOne({
    $or: [
      { email: lower },
      { username: clean },
      { username: upper },
      { registration_number: upper },
    ],
  }).select('+password');

  if (user) return user;

  const wardenProfile = await WardenProfile.findOne({ employee_id: upper });
  if (wardenProfile) {
    user = await User.findById(wardenProfile.user).select('+password');
    if (user) return user;
  }

  const studentProfile = await StudentProfile.findOne({ roll_number: upper });
  if (studentProfile) {
    user = await User.findById(studentProfile.user).select('+password');
  }

  return user;
}

module.exports = {
  signJwtTokens,
  blacklistJwtToken,
  serializeUserProfile,
  validateActiveUserFromPayload,
  refreshAccessToken,
  resolveUserByIdentifier,
};
