const asyncHandler = require('../utils/asyncHandler');
const { paginateArray } = require('../utils/pagination');
const Approval = require('../models/Approval');
const { ROLES } = require('../constants/roles');
const { getApprovalQueueForUser, approveProposal, rejectProposal } = require('../services/approval.service');

const getQueue = asyncHandler(async (req, res) => {
  const queue = await getApprovalQueueForUser(req.user);
  return res.status(200).json(paginateArray(queue, req));
});

const approve = asyncHandler(async (req, res) => {
  const remarks = req.body?.remarks || 'Approved by hostel authority';
  const result = await approveProposal({
    proposalId: req.params.id,
    approverUser: req.userDoc,
    remarks,
    req,
  });
  return res.status(200).json(result);
});

const reject = asyncHandler(async (req, res) => {
  const remarks = req.body?.remarks || req.body?.reason || 'Rejected by hostel authority';
  const result = await rejectProposal({
    proposalId: req.params.id,
    approverUser: req.userDoc,
    remarks,
    req,
  });
  return res.status(200).json(result);
});

const listApprovalRecords = asyncHandler(async (req, res) => {
  const query = req.user.role === ROLES.WARDEN ? { approver: req.user.id } : {};
  const records = await Approval.find(query)
    .populate('proposal', 'reference_code cycle_length')
    .populate('direct_request', 'reason status')
    .populate('approver', 'email first_name last_name')
    .sort({ decided_at: -1 });

  const formatted = records.map((r) => {
    const json = r.toJSON();
    const approverName = r.approver
      ? `${r.approver.first_name || ''} ${r.approver.last_name || ''}`.trim() || r.approver.email
      : 'Warden Authority';
    return {
      ...json,
      proposal: r.proposal ? String(r.proposal._id) : null,
      proposal_reference: r.proposal?.reference_code || (r.direct_request ? `DIRECT-${String(r.direct_request._id).slice(0, 8).toUpperCase()}` : null),
      approver_name: approverName,
      approver_email: r.approver?.email || '',
    };
  });

  return res.status(200).json(paginateArray(formatted, req));
});

module.exports = {
  getQueue,
  approve,
  reject,
  listApprovalRecords,
};
