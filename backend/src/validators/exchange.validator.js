const { z } = require('zod');
const { ROOM_TYPES } = require('../constants/statuses');

const createExchangeRequestSchema = z.object({
  preferred_hostel: z.string().trim().nullable().optional(),
  preferred_block: z.string().trim().nullable().optional(),
  preferred_room_type: z.enum([...Object.values(ROOM_TYPES), '']).optional().default(''),
  preferred_floor: z.string().trim().optional().default(''),
  preferred_bed: z.string().trim().nullable().optional(),
  reason: z.string().trim().optional().default(''),
});

const respondProposalSchema = z.object({
  accepted: z.boolean({ required_error: 'accepted boolean is required.' }),
  comments: z.string().trim().optional().default(''),
});

const runMatchingSchema = z.object({
  max_cycle_length: z.coerce.number().int().min(2).max(5).optional().default(5),
});

const approveRejectRemarksSchema = z.object({
  remarks: z.string().trim().optional().default(''),
  reason: z.string().trim().optional().default(''),
  target_bed_id: z.string().trim().optional(),
});

module.exports = {
  createExchangeRequestSchema,
  respondProposalSchema,
  runMatchingSchema,
  approveRejectRemarksSchema,
};
