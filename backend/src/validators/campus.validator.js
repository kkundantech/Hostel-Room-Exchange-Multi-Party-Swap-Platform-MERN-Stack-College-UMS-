const { z } = require('zod');
const { HOSTEL_CATEGORIES, BLOCK_GENDER_RESTRICTIONS, ROOM_TYPES } = require('../constants/statuses');

const createHostelSchema = z.object({
  name: z.string().trim().min(2, 'Hostel name is required.'),
  code: z.string().trim().toUpperCase().min(2, 'Hostel code is required.').max(20),
  hostel_category: z.enum(Object.values(HOSTEL_CATEGORIES)).optional().default(HOSTEL_CATEGORIES.BOYS),
  total_floors: z.coerce.number().int().min(1).max(30).optional().default(4),
  description: z.string().trim().optional().default(''),
  is_active: z.boolean().optional().default(true),
});

const updateHostelSchema = createHostelSchema.partial();

const createBlockSchema = z.object({
  hostel: z.string().min(1, 'Hostel is required.'),
  name: z.string().trim().min(1, 'Block name is required.'),
  floor_count: z.coerce.number().int().min(1).max(30).optional().default(4),
  gender_restriction: z.enum(Object.values(BLOCK_GENDER_RESTRICTIONS)).optional().default(BLOCK_GENDER_RESTRICTIONS.BOYS),
});

const createRoomSchema = z.object({
  hostel_id: z.string().optional(),
  hostel: z.string().optional(),
  block: z.string().optional(),
  room_number: z.string().trim().min(1, 'Room number is required.'),
  floor: z.coerce.number().int().min(0).max(30).optional().default(1),
  room_type: z.enum(Object.values(ROOM_TYPES)).optional().default(ROOM_TYPES.DOUBLE),
  capacity: z.coerce.number().int().min(1).max(6).optional().default(2),
  is_active: z.boolean().optional().default(true),
  is_available_for_exchange: z.boolean().optional().default(true),
});

const updateRoomSchema = createRoomSchema.partial();

const updatePolicySchema = z.object({
  value: z.union([z.string(), z.number(), z.boolean()]).transform((v) => String(v)),
  description: z.string().trim().optional(),
  is_active: z.boolean().optional(),
  change_reason: z.string().trim().min(3, 'A change_reason is required for policy audit compliance.').optional(),
  reason: z.string().trim().optional(),
});

const createPolicySchema = z.object({
  key: z.string().trim().toUpperCase().min(2),
  value: z.union([z.string(), z.number(), z.boolean()]).transform((v) => String(v)),
  value_type: z.enum(['INT', 'BOOL', 'STR']).optional().default('STR'),
  description: z.string().trim().optional().default(''),
  is_active: z.boolean().optional().default(true),
});

const simulatePolicySchema = z.object({
  policy_key: z.string().trim().toUpperCase().min(2),
  proposed_value: z.union([z.string(), z.number(), z.boolean()]).transform((v) => String(v)),
});

module.exports = {
  createHostelSchema,
  updateHostelSchema,
  createBlockSchema,
  createRoomSchema,
  updateRoomSchema,
  updatePolicySchema,
  createPolicySchema,
  simulatePolicySchema,
};
