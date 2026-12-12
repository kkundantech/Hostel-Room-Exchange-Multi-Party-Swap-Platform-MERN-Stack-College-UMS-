const express = require('express');
const { authenticate } = require('../middleware/auth');
const { authLimiter, otpLimiter } = require('../middleware/rateLimiter');
const validate = require('../middleware/validate');
const authValidator = require('../validators/auth.validator');
const authCtrl = require('../controllers/auth.controller');
const signupCtrl = require('../controllers/signup.controller');
const pwResetCtrl = require('../controllers/passwordReset.controller');

const router = express.Router();

// Core JWT auth & session
router.post('/login', authLimiter, validate(authValidator.loginSchema), authCtrl.login);
router.post('/token/refresh', authLimiter, validate(authValidator.refreshSchema), authCtrl.refresh);
router.post('/logout', authenticate, authCtrl.logout);
router.get('/me', authenticate, authCtrl.me);
router.get('/session', authenticate, authCtrl.me);
router.post('/password/change', authenticate, validate(authValidator.changePasswordSchema), authCtrl.changePassword);
router.post('/register', authLimiter, authCtrl.register);

// Legacy Student & Warden OTP registration
router.post(
  '/student/signup/request-otp',
  otpLimiter,
  validate(authValidator.studentSignupRequestSchema),
  signupCtrl.studentRequestOtp
);
router.post(
  '/student/signup/verify-otp',
  otpLimiter,
  validate(authValidator.studentSignupVerifySchema),
  signupCtrl.studentVerifyOtp
);
router.post(
  '/student/signup/complete',
  authLimiter,
  validate(authValidator.studentSignupCompleteSchema),
  signupCtrl.studentComplete
);

router.post(
  '/warden/signup/request-otp',
  otpLimiter,
  validate(authValidator.wardenSignupRequestSchema),
  signupCtrl.wardenRequestOtp
);
router.post(
  '/warden/signup/verify-otp',
  otpLimiter,
  validate(authValidator.wardenSignupVerifySchema),
  signupCtrl.wardenVerifyOtp
);
router.post(
  '/warden/signup/complete',
  authLimiter,
  validate(authValidator.wardenSignupCompleteSchema),
  signupCtrl.wardenComplete
);

// Institutional OTP & link password reset
router.post(
  '/password/request-reset',
  otpLimiter,
  validate(authValidator.passwordResetRequestSchema),
  pwResetCtrl.requestResetOtp
);
router.post(
  '/password/verify-reset-otp',
  otpLimiter,
  validate(authValidator.passwordResetVerifySchema),
  pwResetCtrl.verifyResetOtp
);
router.post(
  '/password/reset',
  authLimiter,
  validate(authValidator.passwordResetCompleteSchema),
  pwResetCtrl.completePasswordReset
);
router.post('/password/reset-link', otpLimiter, pwResetCtrl.requestResetLink);
router.post('/password/reset/confirm', authLimiter, pwResetCtrl.confirmResetLink);

module.exports = router;
