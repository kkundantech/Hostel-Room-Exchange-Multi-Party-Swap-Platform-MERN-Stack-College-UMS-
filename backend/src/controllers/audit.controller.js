const asyncHandler = require('../utils/asyncHandler');
const { paginateArray } = require('../utils/pagination');
const AuditEntry = require('../models/AuditEntry');

const listAuditLogs = asyncHandler(async (req, res) => {
  const { action, search } = req.query;
  const query = {};
  if (action && action !== 'ALL') {
    query.action = action;
  }
  if (search) {
    const regex = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [
      { action: regex },
      { actor_email: regex },
      { description: regex },
      { target_type: regex },
      { target_id: regex },
    ];
  }

  const entries = await AuditEntry.find(query).sort({ created_at: -1 }).limit(300);
  return res.status(200).json(paginateArray(entries.map((e) => e.toJSON()), req));
});

module.exports = {
  listAuditLogs,
};
