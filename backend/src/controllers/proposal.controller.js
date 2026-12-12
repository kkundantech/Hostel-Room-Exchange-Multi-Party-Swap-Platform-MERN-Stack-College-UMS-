const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/apiError');
const { paginateArray } = require('../utils/pagination');
const ExchangeProposal = require('../models/ExchangeProposal');
const { PROPOSAL_STATUSES } = require('../constants/statuses');
const { listScopedProposals, serializeProposal, respondToProposal } = require('../services/proposal.service');

const listProposals = asyncHandler(async (req, res) => {
  const serialized = await listScopedProposals(req.user);
  return res.status(200).json(paginateArray(serialized, req));
});

const getProposal = asyncHandler(async (req, res) => {
  const prop = await ExchangeProposal.findById(req.params.id);
  if (!prop) throw new ApiError(404, 'Exchange proposal not found.');
  return res.status(200).json(await serializeProposal(prop));
});

const getPendingProposalCount = asyncHandler(async (req, res) => {
  const scoped = await listScopedProposals(req.user);
  let count = 0;

  if (req.user.role === 'STUDENT') {
    count = scoped.filter((p) => {
      if (p.status !== PROPOSAL_STATUSES.PENDING_ACCEPTANCE) return false;
      const myPart = p.participants.find((part) => String(part.student_id) === String(req.user.id));
      return myPart && !myPart.accepted && !myPart.declined;
    }).length;
  } else {
    count = scoped.filter((p) => p.status === PROPOSAL_STATUSES.PENDING_APPROVAL).length;
  }

  return res.status(200).json({ count, pending_count: count });
});

const respondProposal = asyncHandler(async (req, res) => {
  const updated = await respondToProposal({
    proposalId: req.params.id,
    user: req.userDoc,
    accepted: req.body.accepted,
    comments: req.body.comments || '',
    req,
  });
  return res.status(200).json(updated);
});

module.exports = {
  listProposals,
  getProposal,
  getPendingProposalCount,
  respondProposal,
};
