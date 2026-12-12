/**
 * Canonical role definitions & role groups mirroring Django apps/accounts/permissions.py.
 */
const ROLES = Object.freeze({
  STUDENT: 'STUDENT',
  WARDEN: 'WARDEN',
  CHIEF_WARDEN: 'CHIEF_WARDEN',
  HOSTEL_ADMIN: 'HOSTEL_ADMIN',
  DEAN: 'DEAN',
  SUPER_ADMIN: 'SUPER_ADMIN',
});

const ROLE_VALUES = Object.freeze(Object.values(ROLES));

const WARDEN_ROLES = Object.freeze([ROLES.WARDEN, ROLES.CHIEF_WARDEN]);
const ADMIN_ROLES = Object.freeze([ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN]);
const EXECUTIVE_AND_ADMIN_ROLES = Object.freeze([
  ROLES.HOSTEL_ADMIN,
  ROLES.CHIEF_WARDEN,
  ROLES.DEAN,
  ROLES.SUPER_ADMIN,
]);
const ADMIN_AND_WARDEN_ROLES = Object.freeze([
  ROLES.WARDEN,
  ROLES.CHIEF_WARDEN,
  ROLES.HOSTEL_ADMIN,
  ROLES.DEAN,
  ROLES.SUPER_ADMIN,
]);

module.exports = {
  ROLES,
  ROLE_VALUES,
  WARDEN_ROLES,
  ADMIN_ROLES,
  EXECUTIVE_AND_ADMIN_ROLES,
  ADMIN_AND_WARDEN_ROLES,
};
