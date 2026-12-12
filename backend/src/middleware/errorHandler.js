const env = require('../config/env');
const logger = require('../config/logger');
const ApiError = require('../utils/apiError');

function notFoundHandler(req, res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let statusCode = err.statusCode || 500;
  let detail = err.detail || err.message || 'Internal server error.';
  let fieldErrors = err.fieldErrors || null;

  // Mongoose ValidationError
  if (err.name === 'ValidationError' && err.errors) {
    statusCode = 400;
    fieldErrors = {};
    for (const [field, val] of Object.entries(err.errors)) {
      fieldErrors[field] = [val.message];
    }
    const firstField = Object.keys(fieldErrors)[0];
    detail = firstField ? fieldErrors[firstField][0] : 'Validation failed.';
  } else if (err.name === 'CastError') {
    statusCode = 400;
    detail = `Invalid identifier format for '${err.path || 'id'}'.`;
  } else if (err.code === 11000) {
    statusCode = 400;
    const dupKeys = err.keyValue ? Object.keys(err.keyValue) : [];
    const primaryKey = dupKeys[0] || 'record';
    detail = `Duplicate value for ${primaryKey}. Record already exists.`;
    if (dupKeys.length > 0) {
      fieldErrors = { [primaryKey]: [detail] };
    }
  } else if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    statusCode = 401;
    detail = err.name === 'TokenExpiredError' ? 'Token has expired.' : 'Invalid authentication token.';
  } else if (err.name === 'MulterError') {
    statusCode = 400;
    detail = err.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file exceeds the 2 MB size limit.'
      : err.message;
  }

  if (statusCode >= 500) {
    logger.error('Unhandled backend exception', {
      path: req.originalUrl,
      method: req.method,
      error: err.message,
      stack: env.isProduction ? undefined : err.stack,
    });
    if (env.isProduction) {
      detail = 'An unexpected internal error occurred. Please contact support.';
    }
  }

  const payload = {
    success: false,
    status_code: statusCode,
    detail,
    error: detail,
    errors: fieldErrors || { detail },
  };

  if (fieldErrors && typeof fieldErrors === 'object') {
    for (const [k, v] of Object.entries(fieldErrors)) {
      if (!(k in payload)) {
        payload[k] = v;
      }
    }
  }

  return res.status(statusCode).json(payload);
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
