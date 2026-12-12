const crypto = require('crypto');
const ApiError = require('../utils/apiError');
const { withDbTransaction, supportsTransactions } = require('../config/db');
const ExchangeProposal = require('../models/ExchangeProposal');
const ExchangeRequest = require('../models/ExchangeRequest');
const RoomAllocation = require('../models/RoomAllocation');
const StudentProfile = require('../models/StudentProfile');
const Bed = require('../models/Bed');
const Approval = require('../models/Approval');
const TransferRecord = require('../models/TransferRecord');
const WardenProfile = require('../models/WardenProfile');
const { ROLES } = require('../constants/roles');
const {
  PROPOSAL_STATUSES,
  REQUEST_STATUSES,
  APPROVAL_DECISIONS,
  TRANSFER_TYPES,
} = require('../constants/statuses');
const { AUDIT_ACTIONS, NOTIFICATION_TYPES } = require('../constants/auditActions');
const { getPolicyMap, evaluateStudentEligibility } = require('./policy.service');
const { getProposalHostelIds, serializeProposal } = require('./proposal.service');
const { buildBedLabel } = require('./matching.service');
const { notifyUsers, createNotification } = require('./notification.service');
const { logAudit } = require('./audit.service');

async function assertWardenScopeForHostelIds(user, targetHostelIds) {
  if (user.role !== ROLES.WARDEN) {
    return; // CHIEF_WARDEN, HOSTEL_ADMIN, SUPER_ADMIN have campus-wide authority
  }
  let assignedIds = (user.assigned_hostels || []).map((h) => String(h.id || h._id || h));
  if (assignedIds.length === 0) {
    const wp = await WardenProfile.findOne({ user: user._id || user.id }).select('assigned_hostels');
    if (wp && wp.assigned_hostels) {
      assignedIds = wp.assigned_hostels.map((id) => String(id));
    }
  }
  const allowed = new Set(assignedIds);
  const intersection = [...targetHostelIds].some((id) => allowed.has(String(id)));
  if (!intersection) {
    throw new ApiError(403, 'You can only approve or reject exchanges touching your assigned hostel(s).');
  }
}

async function getApprovalQueueForUser(user) {
  let proposals = await ExchangeProposal.find({ status: PROPOSAL_STATUSES.PENDING_APPROVAL }).sort({ created_at: 1 });

  if (user.role === ROLES.WARDEN) {
    const allowedIds = new Set((user.assigned_hostels || []).map((h) => String(h.id)));
    const scoped = [];
    for (const p of proposals) {
      const hIds = await getProposalHostelIds(p);
      if ([...hIds].some((id) => allowedIds.has(id))) {
        scoped.push(p);
      }
    }
    proposals = scoped;
  }

  return Promise.all(proposals.map(serializeProposal));
}

async function approveProposal({ proposalId, approverUser, remarks = 'Approved by hostel authority', forceFailAfterPhase1 = false, req = null }) {
  const existing = await ExchangeProposal.findById(proposalId);
  if (!existing) {
    throw new ApiError(404, 'Exchange proposal not found.');
  }

  const hostelIds = await getProposalHostelIds(existing);
  await assertWardenScopeForHostelIds(approverUser, hostelIds);

  if (existing.status === PROPOSAL_STATUSES.APPROVED) {
    throw new ApiError(400, 'This exchange proposal has already been executed and approved.');
  }
  if (existing.status !== PROPOSAL_STATUSES.PENDING_APPROVAL) {
    if (existing.status === PROPOSAL_STATUSES.EXECUTING) {
      throw new ApiError(409, 'This exchange proposal is currently being executed by another request.');
    }
    throw new ApiError(400, `Proposal must be PENDING_APPROVAL before authorization (current: ${existing.status}).`);
  }

  const lockUuid = crypto.randomUUID();
  const claimed = await ExchangeProposal.findOneAndUpdate(
    { _id: proposalId, status: PROPOSAL_STATUSES.PENDING_APPROVAL, execution_lock: null },
    { $set: { status: PROPOSAL_STATUSES.EXECUTING, execution_lock: lockUuid } },
    { returnDocument: 'after' }
  );

  if (!claimed) {
    throw new ApiError(409, 'Concurrent execution detected for this exchange proposal. Refresh and verify.');
  }

  // Track snapshots for standalone rollback safety
  const snapshotOldAllocations = [];
  const createdPhase2Ids = [];

  try {
    if (claimed.expires_at && claimed.expires_at.getTime() < Date.now()) {
      throw new ApiError(400, 'Cannot execute an expired exchange proposal.');
    }

    const participants = [...claimed.participants].sort((a, b) =>
      String(a.student).localeCompare(String(b.student))
    );

    if (participants.length < 2 || participants.some((p) => !p.accepted || p.declined)) {
      throw new ApiError(400, 'All participants must unanimously accept before warden execution.');
    }

    const proposedBedSet = new Set(participants.map((p) => String(p.proposed_bed)));
    if (proposedBedSet.size !== participants.length) {
      throw new ApiError(400, 'Duplicate target bed detected within proposal cycle.');
    }

    const policyMap = await getPolicyMap();
    const enforceGender = policyMap.get('ENFORCE_GENDER_RESTRICTION') ?? true;

    // Validate live state before entering transaction
    const currentAllocationsByStudent = new Map();
    for (const part of participants) {
      const elig = await evaluateStudentEligibility(part.student, policyMap);
      if (!elig.eligible) {
        throw new ApiError(400, `Participant failed live eligibility check: ${elig.errors[0]}`);
      }
      if (String(elig.allocation.bed._id) !== String(part.current_bed)) {
        throw new ApiError(400, 'A participant no longer occupies their original bed. Cycle invalidated.');
      }

      const targetBed = await Bed.findById(part.proposed_bed).populate({
        path: 'room',
        populate: { path: 'hostel' },
      });
      if (!targetBed || !targetBed.is_active || !targetBed.room?.is_active) {
        throw new ApiError(400, `Proposed bed ${part.proposed_bed_label} is currently unavailable.`);
      }
      if (enforceGender && elig.profile.hostel_category !== targetBed.room.hostel.hostel_category) {
        throw new ApiError(400, 'Cross-gender hostel reallocation violates institutional policy.');
      }

      snapshotOldAllocations.push({
        allocationId: elig.allocation._id,
        student: part.student,
        bed: part.current_bed,
        allocated_at: elig.allocation.allocated_at,
      });
      currentAllocationsByStudent.set(String(part.student), elig.allocation);
    }

    const now = new Date();

    const executeSwapMutation = async (session) => {
      const opts = session ? { session } : {};

      // Phase 1: Deallocate all cycle participants deterministically
      for (const part of participants) {
        const alloc = currentAllocationsByStudent.get(String(part.student));
        await RoomAllocation.updateOne(
          { _id: alloc._id, is_active: true },
          { $set: { is_active: false, released_at: now } },
          opts
        );
      }

      if (forceFailAfterPhase1) {
        throw new Error('Injected fault after Phase 1 to test atomic rollback.');
      }

      // Phase 2: Reallocate all participants to target beds
      for (const part of participants) {
        const [newAlloc] = await RoomAllocation.create(
          [
            {
              student: part.student,
              bed: part.proposed_bed,
              allocated_at: now,
              is_active: true,
            },
          ],
          opts
        );
        createdPhase2Ids.push(newAlloc._id);

        await StudentProfile.updateOne(
          { user: part.student },
          { $set: { last_exchange_at: now } },
          opts
        );
      }

      await ExchangeRequest.updateMany(
        { _id: { $in: participants.map((p) => p.exchange_request) } },
        { $set: { status: REQUEST_STATUSES.COMPLETED } },
        opts
      );

      await Approval.create(
        [
          {
            proposal: claimed._id,
            approver: approverUser._id || approverUser.id,
            decision: APPROVAL_DECISIONS.APPROVED,
            remarks: remarks || 'Approved by hostel authority',
            decided_at: now,
          },
        ],
        opts
      );

      await TransferRecord.insertMany(
        participants.map((part) => ({
          proposal: claimed._id,
          student: part.student,
          old_bed: part.current_bed,
          new_bed: part.proposed_bed,
          old_bed_label: part.current_bed_label,
          new_bed_label: part.proposed_bed_label,
          transfer_type: TRANSFER_TYPES.CYCLE,
          approved_by: approverUser._id || approverUser.id,
          transferred_at: now,
        })),
        opts
      );

      await ExchangeProposal.updateOne(
        { _id: claimed._id, execution_lock: lockUuid },
        { $set: { status: PROPOSAL_STATUSES.APPROVED, execution_lock: null } },
        opts
      );
    };

    await withDbTransaction(executeSwapMutation);

    await notifyUsers(
      participants.map((p) => p.student),
      {
        notificationType: NOTIFICATION_TYPES.APPROVAL_GRANTED,
        title: 'Room Swap Executed!',
        message: `Proposal ${claimed.reference_code} has been officially approved. Check your updated bed allocation and transfer letter.`,
        relatedProposalId: claimed._id,
      }
    );

    await logAudit({
      actor: approverUser,
      action: AUDIT_ACTIONS.EXCHANGE_EXECUTED,
      targetType: 'ExchangeProposal',
      targetId: claimed._id,
      description: `Atomically executed ${claimed.cycle_length}-way room exchange ${claimed.reference_code}`,
      metadata: { reference_code: claimed.reference_code, cycle_length: claimed.cycle_length, remarks },
      req,
    });

    const finalized = await ExchangeProposal.findById(claimed._id);
    return serializeProposal(finalized);
  } catch (err) {
    // Compensating rollback in standalone topology (or release execution_lock if tx rolled back)
    if (!supportsTransactions()) {
      if (createdPhase2Ids.length > 0) {
        await RoomAllocation.deleteMany({ _id: { $in: createdPhase2Ids } }).catch(() => {});
      }
      for (const snap of snapshotOldAllocations) {
        await RoomAllocation.updateOne(
          { _id: snap.allocationId },
          { $set: { is_active: true, released_at: null } }
        ).catch(() => {});
      }
    }
    await ExchangeProposal.updateOne(
      { _id: proposalId, execution_lock: lockUuid },
      { $set: { status: PROPOSAL_STATUSES.PENDING_APPROVAL, execution_lock: null } }
    ).catch(() => {});

    if (err instanceof ApiError) throw err;
    throw new ApiError(400, err.message || 'Atomic swap execution failed cleanly and was rolled back.');
  }
}

async function rejectProposal({ proposalId, approverUser, remarks = 'Rejected by hostel authority', req = null }) {
  const proposal = await ExchangeProposal.findById(proposalId);
  if (!proposal) {
    throw new ApiError(404, 'Exchange proposal not found.');
  }

  const hostelIds = await getProposalHostelIds(proposal);
  await assertWardenScopeForHostelIds(approverUser, hostelIds);

  if (![PROPOSAL_STATUSES.PENDING_APPROVAL, PROPOSAL_STATUSES.PENDING_ACCEPTANCE].includes(proposal.status)) {
    throw new ApiError(400, `Cannot reject proposal in '${proposal.status}' status.`);
  }

  proposal.status = PROPOSAL_STATUSES.REJECTED;
  await proposal.save();

  await ExchangeRequest.updateMany(
    { _id: { $in: proposal.participants.map((p) => p.exchange_request) }, status: REQUEST_STATUSES.MATCHED },
    { $set: { status: REQUEST_STATUSES.OPEN } }
  );

  await Approval.create({
    proposal: proposal._id,
    approver: approverUser._id || approverUser.id,
    decision: APPROVAL_DECISIONS.REJECTED,
    remarks: remarks || 'Rejected by hostel authority',
  });

  await notifyUsers(
    proposal.participants.map((p) => p.student),
    {
      notificationType: NOTIFICATION_TYPES.APPROVAL_REJECTED,
      title: 'Exchange Proposal Rejected',
      message: `Proposal ${proposal.reference_code} was rejected by Hostel Authority (${remarks}). Your request has returned to OPEN status.`,
      relatedProposalId: proposal._id,
    }
  );

  await logAudit({
    actor: approverUser,
    action: AUDIT_ACTIONS.PROPOSAL_REJECTED,
    targetType: 'ExchangeProposal',
    targetId: proposal._id,
    description: `Rejected exchange proposal ${proposal.reference_code}`,
    metadata: { remarks },
    req,
  });

  return serializeProposal(proposal);
}

async function approveDirectVacantRequest({ requestId, targetBedId, approverUser, remarks = 'Approved by hostel warden', req = null }) {
  const exReq = await ExchangeRequest.findById(requestId);
  if (!exReq) throw new ApiError(404, 'Exchange request not found.');
  if (exReq.status !== REQUEST_STATUSES.OPEN) {
    throw new ApiError(400, `Only OPEN requests can be directly allocated (current: ${exReq.status}).`);
  }

  const chosenBedId = targetBedId || exReq.preferred_bed;
  if (!chosenBedId) {
    throw new ApiError(400, 'target_bed_id is required for direct vacant room approval.');
  }

  const [studentElig, targetBed] = await Promise.all([
    evaluateStudentEligibility(exReq.student),
    Bed.findById(chosenBedId).populate({
      path: 'room',
      populate: [{ path: 'hostel' }, { path: 'block' }],
    }),
  ]);

  if (!studentElig.eligible || !studentElig.allocation?.bed) {
    throw new ApiError(400, `Student is currently ineligible: ${studentElig.errors[0] || 'No active allocation'}`);
  }
  if (!targetBed || !targetBed.is_active || !targetBed.room?.is_active) {
    throw new ApiError(400, 'Selected target bed or room is inactive/unavailable.');
  }

  const curHostelId = String(studentElig.allocation.bed.room.hostel._id);
  const tgtHostelId = String(targetBed.room.hostel._id);

  // Strict gender isolation check before or alongside scope
  if (studentElig.profile.hostel_category !== targetBed.room.hostel.hostel_category) {
    throw new ApiError(
      400,
      `Cross-gender transfer prohibited (${studentElig.profile.hostel_category} student cannot move into ${targetBed.room.hostel.hostel_category} hostel).`
    );
  }

  await assertWardenScopeForHostelIds(approverUser, new Set([curHostelId, tgtHostelId]));

  const existingOccupant = await RoomAllocation.findOne({ bed: targetBed._id, is_active: true });
  if (existingOccupant) {
    throw new ApiError(400, 'Target bed is currently occupied. Direct transfer requires a vacant bed.');
  }

  const oldBedLabel = buildBedLabel(studentElig.allocation.bed);
  const newBedLabel = buildBedLabel(targetBed);
  const now = new Date();

  let newAllocId = null;
  try {
    await withDbTransaction(async (session) => {
      const opts = session ? { session } : {};
      await RoomAllocation.updateOne(
        { _id: studentElig.allocation._id, is_active: true },
        { $set: { is_active: false, released_at: now } },
        opts
      );

      const [newAlloc] = await RoomAllocation.create(
        [
          {
            student: exReq.student,
            bed: targetBed._id,
            allocated_at: now,
            is_active: true,
          },
        ],
        opts
      );
      newAllocId = newAlloc._id;

      await StudentProfile.updateOne(
        { user: exReq.student },
        { $set: { last_exchange_at: now } },
        opts
      );

      await ExchangeRequest.updateOne(
        { _id: exReq._id },
        { $set: { status: REQUEST_STATUSES.COMPLETED } },
        opts
      );

      await Approval.create(
        [
          {
            direct_request: exReq._id,
            approver: approverUser._id || approverUser.id,
            decision: APPROVAL_DECISIONS.APPROVED,
            remarks,
            decided_at: now,
          },
        ],
        opts
      );

      await TransferRecord.create(
        [
          {
            direct_request: exReq._id,
            student: exReq.student,
            old_bed: studentElig.allocation.bed._id,
            new_bed: targetBed._id,
            old_bed_label: oldBedLabel,
            new_bed_label: newBedLabel,
            transfer_type: TRANSFER_TYPES.DIRECT,
            approved_by: approverUser._id || approverUser.id,
            transferred_at: now,
          },
        ],
        opts
      );
    });
  } catch (err) {
    if (!supportsTransactions()) {
      if (newAllocId) await RoomAllocation.deleteOne({ _id: newAllocId }).catch(() => {});
      await RoomAllocation.updateOne(
        { _id: studentElig.allocation._id },
        { $set: { is_active: true, released_at: null } }
      ).catch(() => {});
    }
    throw err;
  }

  await createNotification({
    recipientId: exReq.student,
    notificationType: NOTIFICATION_TYPES.APPROVAL_GRANTED,
    title: 'Direct Room Transfer Approved',
    message: `Your room change request has been approved! You are now allocated to ${newBedLabel}.`,
  });

  await logAudit({
    actor: approverUser,
    action: AUDIT_ACTIONS.DIRECT_EXCHANGE_APPROVED,
    targetType: 'ExchangeRequest',
    targetId: exReq._id,
    description: `Directly approved vacant bed transfer ${oldBedLabel} -> ${newBedLabel}`,
    req,
  });

  return {
    detail: 'Direct room change approved and executed atomically.',
    old_bed_label: oldBedLabel,
    new_bed_label: newBedLabel,
  };
}

async function rejectDirectRequest({ requestId, approverUser, remarks = 'Rejected by hostel warden', req = null }) {
  const exReq = await ExchangeRequest.findById(requestId);
  if (!exReq) throw new ApiError(404, 'Exchange request not found.');
  if (![REQUEST_STATUSES.OPEN, REQUEST_STATUSES.MATCHED].includes(exReq.status)) {
    throw new ApiError(400, `Cannot reject request in '${exReq.status}' status.`);
  }

  const curBed = await Bed.findById(exReq.current_bed).populate('room', 'hostel');
  if (curBed?.room?.hostel) {
    await assertWardenScopeForHostelIds(approverUser, new Set([String(curBed.room.hostel)]));
  }

  exReq.status = REQUEST_STATUSES.CANCELLED;
  await exReq.save();

  await Approval.create({
    direct_request: exReq._id,
    approver: approverUser._id || approverUser.id,
    decision: APPROVAL_DECISIONS.REJECTED,
    remarks,
  });

  await createNotification({
    recipientId: exReq.student,
    notificationType: NOTIFICATION_TYPES.APPROVAL_REJECTED,
    title: 'Room Exchange Request Declined',
    message: `Your exchange request was declined by Hostel Authority (${remarks}).`,
  });

  await logAudit({
    actor: approverUser,
    action: AUDIT_ACTIONS.EXCHANGE_REQUEST_REJECTED,
    targetType: 'ExchangeRequest',
    targetId: exReq._id,
    description: `Rejected exchange request (${remarks})`,
    req,
  });

  return { detail: 'Exchange request rejected.' };
}

module.exports = {
  getApprovalQueueForUser,
  approveProposal,
  rejectProposal,
  approveDirectVacantRequest,
  rejectDirectRequest,
};
