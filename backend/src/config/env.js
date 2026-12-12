const path = require('path');
const dotenv = require('dotenv');

const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PRODUCTION = NODE_ENV === 'production';
const IS_TEST = NODE_ENV === 'test';

if (!IS_TEST) {
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });
}

function assertProductionSecret(name, minLength = 32) {
  const val = process.env[name];
  if (!val || val.length < minLength || val.startsWith('replace-with-') || val.startsWith('REPLACE_WITH_')) {
    throw new Error(`[Security Fatal] Missing or weak production secret for environment variable "${name}".`);
  }
  return val;
}

const DEV_JWT_ACCESS_FALLBACK = 'dev-only-hostelswap-access-secret-key-min-32-chars';
const DEV_JWT_REFRESH_FALLBACK = 'dev-only-hostelswap-refresh-secret-key-min-32-chars';
const DEV_OTP_HMAC_FALLBACK = 'dev-only-hostelswap-otp-hmac-pepper-secret-32c';

const env = Object.freeze({
  nodeEnv: NODE_ENV,
  isProduction: IS_PRODUCTION,
  isTest: IS_TEST,
  port: Number(process.env.PORT || 8000),
  mongoUri: IS_PRODUCTION
    ? assertProductionSecret('MONGO_URI', 15)
    : (IS_TEST
      ? (process.env.MONGO_TEST_URI || 'mongodb://127.0.0.1:27017/hostel_exchange_test')
      : (process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostel_exchange_dev')),
  jwtAccessSecret: IS_PRODUCTION
    ? assertProductionSecret('JWT_ACCESS_SECRET', 32)
    : (process.env.JWT_ACCESS_SECRET || DEV_JWT_ACCESS_FALLBACK),
  jwtRefreshSecret: IS_PRODUCTION
    ? assertProductionSecret('JWT_REFRESH_SECRET', 32)
    : (process.env.JWT_REFRESH_SECRET || DEV_JWT_REFRESH_FALLBACK),
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '12h',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  otpHmacSecret: IS_PRODUCTION
    ? assertProductionSecret('OTP_HMAC_SECRET', 32)
    : (process.env.OTP_HMAC_SECRET || DEV_OTP_HMAC_FALLBACK),
  otpExpiryMinutes: Number(process.env.OTP_EXPIRY_MINUTES || 5),
  otpCooldownSeconds: Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || (IS_TEST ? 0 : 60)),
  otpMaxAttempts: Number(process.env.OTP_MAX_ATTEMPTS || 5),
  corsAllowedOrigins: (
    process.env.CORS_ALLOWED_ORIGINS ||
    'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
  cookieSecure: process.env.COOKIE_SECURE === 'true' || IS_PRODUCTION,
  emailProvider: process.env.EMAIL_PROVIDER || (IS_TEST ? 'console' : 'console'),
  emailHost: process.env.EMAIL_HOST || '',
  emailPort: Number(process.env.EMAIL_PORT || 587),
  emailSecure: process.env.EMAIL_SECURE === 'true',
  emailUser: process.env.EMAIL_USER || '',
  emailPass: process.env.EMAIL_PASS || '',
  defaultFromEmail: process.env.DEFAULT_FROM_EMAIL || 'RoomSwap Security <noreply@hostel.edu>',
  brevoApiKey: process.env.BREVO_API_KEY || '',
  resendApiKey: process.env.RESEND_API_KEY || '',
  integrationMockMode: process.env.INTEGRATION_MOCK_MODE !== 'false',
  p03ApiBaseUrl: process.env.P03_API_BASE_URL || 'https://p03-api.example.edu/api/v1',
  p03ApiClientId: process.env.P03_API_CLIENT_ID || '',
  p03ApiClientSecret: process.env.P03_API_CLIENT_SECRET || '',
  p03SyncTimeoutMs: Number(process.env.P03_SYNC_TIMEOUT_SECONDS || 10) * 1000,
  erpApiUrl: process.env.ERP_API_URL || 'https://erp-api.example.edu/api/v1',
  erpApiKey: process.env.ERP_API_KEY || '',
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || (IS_TEST ? 5000 : 600)),
  enableCronJobs: !IS_TEST && process.env.ENABLE_CRON_JOBS !== 'false',
});

module.exports = env;
