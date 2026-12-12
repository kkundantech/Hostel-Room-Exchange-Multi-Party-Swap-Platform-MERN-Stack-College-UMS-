const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeValue(input, rejectOperators = false) {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeValue(item, rejectOperators));
  }
  if (typeof input === 'object') {
    const clean = {};
    for (const [key, val] of Object.entries(input)) {
      if (BLOCKED_KEYS.has(key)) continue;
      if (key.startsWith('$') || key.includes('.')) {
        if (rejectOperators) {
          const err = new Error(`Prohibited operator or dotted key detected: '${key}'`);
          err.statusCode = 400;
          throw err;
        }
        continue;
      }
      clean[key] = sanitizeValue(val, rejectOperators);
    }
    return clean;
  }
  return input;
}

/**
 * Strip NoSQL selector operators ($gt, $ne, $where, etc.) and prototype pollution keys.
 */
function sanitizeRequest(req, res, next) {
  try {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      req.body = sanitizeValue(req.body, false);
    }
    if (req.query && typeof req.query === 'object') {
      req.query = sanitizeValue(req.query, false);
    }
    if (req.params && typeof req.params === 'object') {
      req.params = sanitizeValue(req.params, false);
    }
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  sanitizeRequest,
  sanitizeValue,
};
