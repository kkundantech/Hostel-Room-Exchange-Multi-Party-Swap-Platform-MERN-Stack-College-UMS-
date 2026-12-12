const express = require('express');
const { authenticate, requireRoles } = require('../middleware/auth');
const { ROLES } = require('../constants/roles');
const validate = require('../middleware/validate');
const {
  createExchangeRequestSchema,
  respondProposalSchema,
  runMatchingSchema,
  approveRejectRemarksSchema,
} = require('../validators/exchange.validator');
const exReqCtrl = require('../controllers/exchangeRequest.controller');
const matchCtrl = require('../controllers/matching.controller');
const propCtrl = require('../controllers/proposal.controller');
const appCtrl = require('../controllers/approval.controller');

const router = express.Router();

const STUDENT_ONLY = [authenticate, requireRoles(ROLES.STUDENT)];
const ADMIN_ONLY = [authenticate, requireRoles(ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN)];
const WARDEN_OR_ADMIN = [
  authenticate,
  requireRoles(ROLES.WARDEN, ROLES.CHIEF_WARDEN, ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN),
];

function buildExchangeRequestRouter() {
  const r = express.Router();
  r.get('/check-eligibility', ...STUDENT_ONLY, exReqCtrl.checkEligibility);
  r.get('/validate_eligibility', ...STUDENT_ONLY, exReqCtrl.checkEligibility);
  r.get('/browse', ...STUDENT_ONLY, exReqCtrl.browseRooms);
  r.get('/', authenticate, exReqCtrl.listRequests);
  r.post('/', ...STUDENT_ONLY, validate(createExchangeRequestSchema), exReqCtrl.createRequest);
  r.get('/:id', authenticate, exReqCtrl.getRequest);
  r.get('/:id/validate', authenticate, exReqCtrl.validateRequest);
  r.post('/:id/withdraw', ...STUDENT_ONLY, exReqCtrl.withdrawRequest);
  r.post('/:id/assign', ...ADMIN_ONLY, exReqCtrl.assignRequest);
  r.post('/:id/review-note', ...ADMIN_ONLY, exReqCtrl.addReviewNote);
  r.post('/:id/approve', ...WARDEN_OR_ADMIN, exReqCtrl.approveDirectRequest);
  r.post('/:id/reject', ...WARDEN_OR_ADMIN, exReqCtrl.rejectDirect);
  return r;
}

const exReqRouter = buildExchangeRequestRouter();
router.use('/exchange-requests', exReqRouter);
router.use('/requests', exReqRouter);

// Matching Engine routes (+ compatibility /matches aliases)
router.get('/matching/preview', ...ADMIN_ONLY, matchCtrl.previewMatches);
router.post('/matching/run', ...ADMIN_ONLY, validate(runMatchingSchema), matchCtrl.triggerMatchingRun);
router.get('/matches', ...ADMIN_ONLY, matchCtrl.previewMatches);
router.post('/matches/run', ...ADMIN_ONLY, validate(runMatchingSchema), matchCtrl.triggerMatchingRun);

// Proposals lifecycle routes
router.get('/proposals/pending-count', authenticate, propCtrl.getPendingProposalCount);
router.get('/proposals', authenticate, propCtrl.listProposals);
router.get('/proposals/:id', authenticate, propCtrl.getProposal);
router.post('/proposals/:id/respond', ...STUDENT_ONLY, validate(respondProposalSchema), propCtrl.respondProposal);

// Approvals routes
router.get('/approvals/queue', ...WARDEN_OR_ADMIN, appCtrl.getQueue);
router.post('/approvals/:id/approve', ...WARDEN_OR_ADMIN, validate(approveRejectRemarksSchema), appCtrl.approve);
router.post('/approvals/:id/reject', ...WARDEN_OR_ADMIN, validate(approveRejectRemarksSchema), appCtrl.reject);
router.get('/approval-records', ...WARDEN_OR_ADMIN, appCtrl.listApprovalRecords);

module.exports = router;
