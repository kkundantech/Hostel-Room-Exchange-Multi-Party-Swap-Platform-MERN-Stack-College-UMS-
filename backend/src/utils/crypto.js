const crypto = require('crypto');
const env = require('../config/env');

function generateOtpCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function hmacOtp(purpose, identifier, code) {
  const payload = `${String(purpose).toUpperCase()}:${String(identifier).trim().toUpperCase()}:${String(code).trim()}`;
  return crypto.createHmac('sha256', env.otpHmacSecret).update(payload).digest('hex');
}

function generateVerificationToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function safeTimingEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function maskEmail(email) {
  if (!email || !email.includes('@')) return 'your email';
  const [local, domain] = email.split('@');
  if (local.length <= 2) {
    return `${local[0] || '*'}***@${domain}`;
  }
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(6, local.length - 2))}@${domain}`;
}

module.exports = {
  generateOtpCode,
  hmacOtp,
  generateVerificationToken,
  hashToken,
  safeTimingEqual,
  maskEmail,
};
