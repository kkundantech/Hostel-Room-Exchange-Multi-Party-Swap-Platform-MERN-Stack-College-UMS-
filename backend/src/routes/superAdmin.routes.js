const express = require('express');
const { authenticate, requireRoles } = require('../middleware/auth');
const { ROLES } = require('../constants/roles');
const validate = require('../middleware/validate');
const { uploadCsv } = require('../middleware/upload');
const {
  createAuthorizedStudentSchema,
  createAuthorizedWardenSchema,
  superAdminAddAdminSchema,
  updateAuthorizedIdentitySchema,
} = require('../validators/governance.validator');
const superCtrl = require('../controllers/superAdmin.controller');

const router = express.Router();
const SUPER_ADMIN_ONLY = [authenticate, requireRoles(ROLES.SUPER_ADMIN)];

router.use(...SUPER_ADMIN_ONLY);

function mountIdentitySubRouter() {
  const r = express.Router();
  r.get('/', superCtrl.listIdentities);
  r.post('/students', validate(createAuthorizedStudentSchema), superCtrl.addStudentIdentity);
  r.post('/wardens', validate(createAuthorizedWardenSchema), superCtrl.addWardenIdentity);
  r.post('/admins', validate(superAdminAddAdminSchema), superCtrl.addAdminIdentity);
  r.post('/import-csv', uploadCsv.single('file'), superCtrl.importIdentitiesCsv);
  r.get('/:id', superCtrl.getIdentity);
  r.patch('/:id', validate(updateAuthorizedIdentitySchema), superCtrl.updateIdentity);
  r.put('/:id', validate(updateAuthorizedIdentitySchema), superCtrl.updateIdentity);
  r.delete('/:id', superCtrl.deleteIdentity);
  r.post('/:id/deallocate-room', superCtrl.deallocateIdentityRoom);
  r.post('/:id/unassign-hostel', superCtrl.unassignIdentityHostel);
  r.post('/:id/resend-invitation', superCtrl.resendInvitation);
  return r;
}

const identitySubRouter = mountIdentitySubRouter();
router.use('/authorized-identities', identitySubRouter);
router.use('/identities', identitySubRouter);

router.post('/accounts/:id/suspend', superCtrl.suspendAccount);
router.post('/accounts/:id/reactivate', superCtrl.reactivateAccount);
router.post('/accounts/:id/revoke', superCtrl.revokeAccount);
router.post('/users/:id/suspend', superCtrl.suspendAccount);
router.post('/users/:id/reactivate', superCtrl.reactivateAccount);
router.post('/users/:id/revoke', superCtrl.revokeAccount);

router.get('/audit-logs', superCtrl.getSuperAdminAuditLogs);
router.get('/metrics', superCtrl.getSuperAdminMetrics);

module.exports = router;
