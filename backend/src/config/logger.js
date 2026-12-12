const env = require('./env');

const REDACTED_KEYS = new Set([
  'password',
  'new_password',
  'confirm_password',
  'current_password',
  'otp',
  'code',
  'access',
  'refresh',
  'token',
  'verification_token',
  'email_pass',
  'jwt_secret',
]);

function sanitizeMeta(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeMeta(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (REDACTED_KEYS.has(String(key).toLowerCase())) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeMeta(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function formatLine(level, message, meta) {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    message,
  };
  if (meta !== undefined) {
    payload.meta = sanitizeMeta(meta);
  }
  return JSON.stringify(payload);
}

const logger = {
  info(message, meta) {
    if (!env.isTest) {
      console.log(formatLine('INFO', message, meta));
    }
  },
  warn(message, meta) {
    if (!env.isTest || process.env.LOG_WARNINGS === 'true') {
      console.warn(formatLine('WARN', message, meta));
    }
  },
  error(message, meta) {
    if (!env.isTest) {
      console.error(formatLine('ERROR', message, meta));
    }
  },
};

module.exports = logger;
