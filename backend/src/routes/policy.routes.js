const express = require('express');
const { authenticate, requireRoles } = require('../middleware/auth');
const { ROLES } = require('../constants/roles');
const validate = require('../middleware/validate');
const {
  createPolicySchema,
  updatePolicySchema,
  simulatePolicySchema,
} = require('../validators/campus.validator');
const policyCtrl = require('../controllers/policy.controller');

const router = express.Router();
const ADMIN_ONLY = [authenticate, requireRoles(ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN)];

router.post('/simulate', ...ADMIN_ONLY, validate(simulatePolicySchema), policyCtrl.simulatePolicy);
router.get('/:id/history', ...ADMIN_ONLY, policyCtrl.getHistory);
router.get('/', authenticate, policyCtrl.listPolicies);
router.post('/', ...ADMIN_ONLY, validate(createPolicySchema), policyCtrl.createPolicy);
router.get('/:id', authenticate, policyCtrl.getPolicy);
router.patch('/:id', ...ADMIN_ONLY, validate(updatePolicySchema), policyCtrl.updatePolicy);
router.put('/:id', ...ADMIN_ONLY, validate(updatePolicySchema), policyCtrl.updatePolicy);

module.exports = router;
