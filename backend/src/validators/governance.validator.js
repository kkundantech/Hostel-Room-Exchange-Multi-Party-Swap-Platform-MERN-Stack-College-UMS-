const { z } = require('zod');
const { ROLES } = require('../constants/roles');
const { AUTHORIZATION_STATUSES, GENDERS, HOSTEL_CATEGORIES } = require('../constants/statuses');

const createAuthorizedStudentSchema = z.object({
  registration_number: z.string().trim().toUpperCase().min(6).max(20),
  email: z.string().trim().toLowerCase().email('Valid institutional email is required.'),
  full_name: z.string().trim().optional().default(''),
  gender: z.enum(Object.values(GENDERS)).optional().default(GENDERS.MALE),
  approved_eligibility: z.enum(Object.values(HOSTEL_CATEGORIES)).optional().default(HOSTEL_CATEGORIES.BOYS),
  eligibility_classification: z.enum(Object.values(HOSTEL_CATEGORIES)).optional(),
  department: z.string().trim().optional().default(''),
  year_of_study: z.coerce.number().int().min(1).max(6).optional().default(1),
  contact_number: z.string().trim().optional().default(''),
  phone: z.string().trim().optional(),
  initial_hostel_code: z.string().trim().toUpperCase().optional().default(''),
  initial_room: z.string().trim().optional().default(''),
  initial_bed: z.string().trim().toUpperCase().optional().default('A'),
  authorization_status: z.enum(Object.values(AUTHORIZATION_STATUSES)).optional().default(AUTHORIZATION_STATUSES.ACTIVE),
});

const updateAuthorizedStudentSchema = createAuthorizedStudentSchema.partial();

const createAuthorizedWardenSchema = z.object({
  warden_id: z.string().trim().toUpperCase().min(2).max(30),
  email: z.string().trim().toLowerCase().email('Valid institutional email is required.'),
  full_name: z.string().trim().optional().default(''),
  role: z.enum([ROLES.WARDEN, ROLES.CHIEF_WARDEN]).optional().default(ROLES.WARDEN),
  phone: z.string().trim().optional().default(''),
  assigned_hostels: z.array(z.union([z.string(), z.number()])).optional().default([]),
  assigned_hostel_ids: z.array(z.union([z.string(), z.number()])).optional(),
  authorization_status: z.enum(Object.values(AUTHORIZATION_STATUSES)).optional().default(AUTHORIZATION_STATUSES.ACTIVE),
  permissions: z.array(z.string()).optional().default([]),
});

const updateAuthorizedWardenSchema = createAuthorizedWardenSchema.partial();

const superAdminAddAdminSchema = z.object({
  staff_id: z.string().trim().toUpperCase().min(2).max(30),
  full_name: z.string().trim().min(2, 'Full name is required.'),
  email: z.string().trim().toLowerCase().email('Valid institutional email is required.'),
  role: z.enum([ROLES.HOSTEL_ADMIN, ROLES.DEAN]).optional().default(ROLES.HOSTEL_ADMIN),
  permissions: z.array(z.string()).optional().default([]),
});

const updateAuthorizedIdentitySchema = z.object({
  full_name: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).optional(),
  trusted_email: z.string().trim().toLowerCase().email().optional(),
  role: z.string().trim().optional(),
  gender: z.enum([...Object.values(GENDERS), '']).optional(),
  eligibility_classification: z.enum([...Object.values(HOSTEL_CATEGORIES), '']).optional(),
  department: z.string().trim().optional(),
  year_of_study: z.coerce.number().int().min(1).max(6).optional(),
  initial_hostel_code: z.string().trim().toUpperCase().optional(),
  initial_room: z.string().trim().optional(),
  initial_bed: z.string().trim().toUpperCase().optional(),
  assigned_hostel_ids: z.array(z.string()).optional(),
  permissions: z.array(z.string()).optional(),
  phone: z.string().trim().optional(),
});

module.exports = {
  createAuthorizedStudentSchema,
  updateAuthorizedStudentSchema,
  createAuthorizedWardenSchema,
  updateAuthorizedWardenSchema,
  superAdminAddAdminSchema,
  updateAuthorizedIdentitySchema,
};
