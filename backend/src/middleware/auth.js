const jwt = require('jsonwebtoken');
const env = require('../config/env');
const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { validateActiveUserFromPayload, serializeUserProfile } = require('../services/auth.service');

function extractTokenFromRequest(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.cookies && req.cookies.access_token) {
    return req.cookies.access_token;
  }
  return null;
}

const authenticate = asyncHandler(async (req, _res, next) => {
  const token = extractTokenFromRequest(req);
  if (!token) {
    throw new ApiError(401, 'Authentication credentials were not provided.');
  }

  let decoded;
  try {
    decoded = jwt.verify(token, env.jwtAccessSecret);
  } catch (err) {
    throw new ApiError(401, err.name === 'TokenExpiredError' ? 'Access token has expired.' : 'Invalid access token.');
  }

  if (decoded.token_type && decoded.token_type !== 'access') {
    throw new ApiError(401, 'Invalid token type.');
  }

  const user = await validateActiveUserFromPayload(decoded, token);
  req.userDoc = user;
  req.user = await serializeUserProfile(user);
  req.tokenPayload = decoded;
  next();
});

const optionalAuthenticate = asyncHandler(async (req, _res, next) => {
  const token = extractTokenFromRequest(req);
  if (!token) return next();
  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret);
    if (decoded.token_type && decoded.token_type !== 'access') return next();
    const user = await validateActiveUserFromPayload(decoded, token);
    req.userDoc = user;
    req.user = await serializeUserProfile(user);
    req.tokenPayload = decoded;
  } catch (err) {
    // Ignore optional auth errors
  }
  next();
});

function requireRoles(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'Authentication required.'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, 'You do not have permission to perform this action.'));
    }
    return next();
  };
}

module.exports = {
  authenticate,
  optionalAuthenticate,
  requireRoles,
  extractTokenFromRequest,
};
