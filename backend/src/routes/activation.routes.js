const express = require('express');
const { otpLimiter, authLimiter } = require('../middleware/rateLimiter');
const validate = require('../middleware/validate');
const {
  activationRequestSchema,
  activationVerifySchema,
  activationSetPasswordSchema,
} = require('../validators/auth.validator');
const activationCtrl = require('../controllers/activation.controller');

const router = express.Router();

router.post('/request-otp', otpLimiter, validate(activationRequestSchema), activationCtrl.requestActivationOtp);
router.post('/verify-otp', otpLimiter, validate(activationVerifySchema), activationCtrl.verifyActivationOtp);
router.post('/set-password', authLimiter, validate(activationSetPasswordSchema), activationCtrl.setActivationPassword);

module.exports = router;
