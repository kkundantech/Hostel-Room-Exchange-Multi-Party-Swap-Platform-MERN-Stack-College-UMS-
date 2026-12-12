const express = require('express');
const { authenticate, requireRoles } = require('../middleware/auth');
const { ROLES } = require('../constants/roles');
const validate = require('../middleware/validate');
const { uploadCsv } = require('../middleware/upload');
const {
  createAuthorizedStudentSchema,
  updateAuthorizedStudentSchema,
  createAuthorizedWardenSchema,
  updateAuthorizedWardenSchema,
} = require('../validators/governance.validator');
const rosterCtrl = require('../controllers/adminRoster.controller');

const router = express.Router();

const ADMIN_ONLY = [authenticate, requireRoles(ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN)];
const ADMIN_OR_WARDEN_READ = [
  authenticate,
  requireRoles(ROLES.WARDEN, ROLES.CHIEF_WARDEN, ROLES.HOSTEL_ADMIN, ROLES.DEAN, ROLES.SUPER_ADMIN),
];

// Authorized Students Roster
router.get('/authorized-students', ...ADMIN_OR_WARDEN_READ, rosterCtrl.listAuthorizedStudents);
router.post(
  '/authorized-students/import',
  ...ADMIN_ONLY,
  uploadCsv.single('file'),
  rosterCtrl.importAuthorizedStudents
);
router.post(
  '/authorized-students',
  ...ADMIN_ONLY,
  validate(createAuthorizedStudentSchema),
  rosterCtrl.createAuthorizedStudent
);
router.patch(
  '/authorized-students/:id',
  ...ADMIN_ONLY,
  validate(updateAuthorizedStudentSchema),
  rosterCtrl.updateAuthorizedStudent
);
router.put(
  '/authorized-students/:id',
  ...ADMIN_ONLY,
  validate(updateAuthorizedStudentSchema),
  rosterCtrl.updateAuthorizedStudent
);
router.delete('/authorized-students/:id', ...ADMIN_ONLY, rosterCtrl.deleteAuthorizedStudent);
router.post(
  '/authorized-students/:id/deallocate-room',
  ...ADMIN_ONLY,
  rosterCtrl.deallocateAuthorizedStudentRoom
);

// Authorized Wardens Roster
router.get('/authorized-wardens', ...ADMIN_ONLY, rosterCtrl.listAuthorizedWardens);
router.post('/authorized-wardens/import', ...ADMIN_ONLY, rosterCtrl.importAuthorizedWardens);
router.post(
  '/authorized-wardens',
  ...ADMIN_ONLY,
  validate(createAuthorizedWardenSchema),
  rosterCtrl.createAuthorizedWarden
);
router.patch(
  '/authorized-wardens/:id',
  ...ADMIN_ONLY,
  validate(updateAuthorizedWardenSchema),
  rosterCtrl.updateAuthorizedWarden
);
router.put(
  '/authorized-wardens/:id',
  ...ADMIN_ONLY,
  validate(updateAuthorizedWardenSchema),
  rosterCtrl.updateAuthorizedWarden
);
router.delete('/authorized-wardens/:id', ...ADMIN_ONLY, rosterCtrl.deleteAuthorizedWarden);
router.post(
  '/authorized-wardens/:id/unassign-hostel',
  ...ADMIN_ONLY,
  rosterCtrl.unassignAuthorizedWardenHostel
);

module.exports = router;
