const rateLimit = require('express-rate-limit');
const env = require('../config/env');

function buildLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        status_code: 429,
        detail: message,
        error: message,
      });
    },
  });
}

const globalApiLimiter = buildLimiter({
  windowMs: env.rateLimitWindowMs,
  max: env.rateLimitMax,
  message: 'Too many requests from this IP. Please slow down and try again later.',
});

const authLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 500 : 40,
  message: 'Too many authentication attempts. Please wait 15 minutes before retrying.',
});

const otpLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 500 : 20,
  message: 'Too many OTP verification requests. Please wait before requesting another code.',
});

module.exports = {
  globalApiLimiter,
  authLimiter,
  otpLimiter,
};
