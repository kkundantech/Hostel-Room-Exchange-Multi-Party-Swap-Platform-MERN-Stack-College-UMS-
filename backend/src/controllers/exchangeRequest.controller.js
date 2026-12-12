const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { paginateArray } = require('../utils/pagination');
const ExchangeRequest = require('../models/ExchangeRequest');
const ExchangeProposal = require('../models/ExchangeProposal');
const RoomAllocation = require('../models/RoomAllocation');
const Hostel = require('../models/Hostel');
const Room = require('../models/Room');
const Bed = require('../models/Bed');
const User = require('../models/User');
const { ROLES } = require('../constants/roles');
const { REQUEST_STATUSES, PROPOSAL_STATUSES } = require('../constants/statuses');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const { evaluateStudentEligibility } = require('../services/policy.service');
const { serializeProposal } = require('../services/proposal.service');
const { approveDirectVacantRequest, rejectDirectRequest } = require('../services/approval.service');
const { notifyUsers } = require('../services/notification.service');
const { logAudit } = require('../services/audit.service');

async function serializeExchangeRequests(reqDocs) {
  if (!reqDocs.length) return [];
  const reqIds = reqDocs.map((r) => r._id);
  const proposals = await ExchangeProposal.find({
    'participants.exchange_request': { $in: reqIds },
    status: { $in: [PROPOSAL_STATUSES.PENDING_ACCEPTANCE, PROPOSAL_STATUSES.PENDING_APPROVAL, PROPOSAL_STATUSES.APPROVED] },
  });

  const proposalByReqId = new Map();
  for (const p of proposals) {
    const serialized = await serializeProposal(p);
    for (const part of p.participants) {
      proposalByReqId.set(String(part.exchange_request), serialized);
    }
  }

  return reqDocs.map((r) => {
    const bed = r.current_bed;
    const room = bed?.room;
    const hostel = room?.hostel;
    const block = room?.block;
    const prefHostel = r.preferred_hostel;
    const s = r.student;

    const currentBedLabel = bed && room && hostel
      ? `${hostel.code}/${block?.name || 'Block A'}/${room.room_number}/${bed.bed_number}`
      : '';

    return {
      ...r.toJSON(),
      student: s && typeof s === 'object'
        ? {
            id: String(s._id),
            email: s.email,
            first_name: s.first_name,
            last_name: s.last_name,
            full_name: `${s.first_name || ''} ${s.last_name || ''}`.trim() || s.email,
            registration_number: s.registration_number,
            username: s.username,
          }
        : String(r.student),
      hostel_id: hostel ? String(hostel._id) : null,
      hostel_name: hostel?.name || '',
      hostel_code: hostel?.code || '',
      current_bed_label: currentBedLabel,
      preferred_hostel: prefHostel && typeof prefHostel === 'object' ? String(prefHostel._id) : prefHostel ? String(prefHostel) : null,
      preferred_hostel_name: prefHostel?.name || 'Any Eligible Hostel',
      preferred_hostel_code: prefHostel?.code || '',
      active_proposal: proposalByReqId.get(String(r._id)) || null,
    };
  });
}

const listRequests = asyncHandler(async (req, res) => {
  const query = {};
  if (req.user.role === ROLES.STUDENT) {
    query.student = req.user.id;
  }

  let docs = await ExchangeRequest.find(query)
    .populate('student', 'email first_name last_name registration_number username')
    .populate({
      path: 'current_bed',
      populate: { path: 'room', populate: [{ path: 'hostel' }, { path: 'block' }] },
    })
    .populate('preferred_hostel', 'name code hostel_category')
    .sort({ created_at: -1 });

  if (req.user.role === ROLES.WARDEN) {
    const allowed = new Set((req.user.assigned_hostels || []).map((h) => h.id));
    docs = docs.filter((r) => {
      const curH = r.current_bed?.room?.hostel?._id;
      const prefH = r.preferred_hostel?._id;
      return (curH && allowed.has(String(curH))) || (prefH && allowed.has(String(prefH)));
    });
  }

  const serialized = await serializeExchangeRequests(docs);
  return res.status(200).json(paginateArray(serialized, req));
});

const getRequest = asyncHandler(async (req, res) => {
  const doc = await ExchangeRequest.findById(req.params.id)
    .populate('student', 'email first_name last_name registration_number username')
    .populate({
      path: 'current_bed',
      populate: { path: 'room', populate: [{ path: 'hostel' }, { path: 'block' }] },
    })
    .populate('preferred_hostel', 'name code hostel_category');
  if (!doc) throw new ApiError(404, 'Exchange request not found.');
  if (req.user.role === ROLES.STUDENT && String(doc.student._id) !== String(req.user.id)) {
    throw new ApiError(403, 'You cannot inspect another student’s exchange request.');
  }
  const [serialized] = await serializeExchangeRequests([doc]);
  return res.status(200).json(serialized);
});

const createRequest = asyncHandler(async (req, res) => {
  const elig = await evaluateStudentEligibility(req.user.id);
  if (!elig.eligible || !elig.allocation?.bed) {
    throw new ApiError(400, elig.errors[0] || 'Student is not eligible to create a swap request.', {
      non_field_errors: elig.errors,
    });
  }

  const existingActive = await ExchangeRequest.findOne({
    student: req.user.id,
    status: { $in: [REQUEST_STATUSES.OPEN, REQUEST_STATUSES.MATCHED] },
  });
  if (existingActive) {
    throw new ApiError(400, 'You already have an active (OPEN or MATCHED) exchange request.', {
      non_field_errors: ['You already have an active exchange request.'],
    });
  }

  let prefHostel = null;
  if (req.body.preferred_hostel) {
    prefHostel = await Hostel.findById(req.body.preferred_hostel).catch(() => null);
    if (!prefHostel) {
      prefHostel = await Hostel.findOne({ code: String(req.body.preferred_hostel).toUpperCase() });
    }
    if (!prefHostel) {
      throw new ApiError(400, 'Selected preferred hostel was not found.');
    }
    if (prefHostel.hostel_category !== elig.profile.hostel_category) {
      throw new ApiError(
        400,
        `Gender category restriction: ${elig.profile.hostel_category} residents cannot request swaps into ${prefHostel.hostel_category} hostels.`,
        {
          non_field_errors: [`Cannot swap into ${prefHostel.hostel_category} hostel.`],
        }
      );
    }
  }

  let floorWarning = '';
  const floorNumMatch = String(req.body.preferred_floor || '').match(/\d+/);
  const requestedFloor = floorNumMatch ? Number.parseInt(floorNumMatch[0], 10) : null;
  if (requestedFloor !== null && prefHostel) {
    const roomsOnFloor = await Room.find({ hostel: prefHostel._id, floor: requestedFloor, is_active: true });
    if (roomsOnFloor.length === 0) {
      floorWarning = `No rooms configured on Floor ${requestedFloor} in ${prefHostel.code}; your request remains active for cycle matching.`;
    } else {
      const floorBeds = await Bed.find({ room: { $in: roomsOnFloor.map((r) => r._id) }, is_active: true });
      const occupiedCount = await RoomAllocation.countDocuments({
        bed: { $in: floorBeds.map((b) => b._id) },
        is_active: true,
      });
      if (floorBeds.length > 0 && occupiedCount >= floorBeds.length) {
        floorWarning = `Floor ${requestedFloor} in ${prefHostel.code} is currently 100% occupied; mutual cycle swap matching will be required.`;
      }
    }
  }

  const created = await ExchangeRequest.create({
    student: req.user.id,
    current_bed: elig.allocation.bed._id,
    preferred_hostel: prefHostel ? prefHostel._id : null,
    preferred_block: req.body.preferred_block || null,
    preferred_room_type: req.body.preferred_room_type || '',
    preferred_floor: req.body.preferred_floor || '',
    preferred_bed: req.body.preferred_bed || null,
    reason: req.body.reason || '',
    status: REQUEST_STATUSES.OPEN,
  });

  await created.populate('student', 'email first_name last_name registration_number username');
  await created.populate({
    path: 'current_bed',
    populate: { path: 'room', populate: [{ path: 'hostel' }, { path: 'block' }] },
  });
  await created.populate('preferred_hostel', 'name code hostel_category');

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.EXCHANGE_REQUEST_CREATED,
    targetType: 'ExchangeRequest',
    targetId: created._id,
    description: `Student created exchange request`,
    req,
  });

  const [serialized] = await serializeExchangeRequests([created]);
  return res.status(201).json({
    ...serialized,
    floor_warning: floorWarning || null,
  });
});

const withdrawRequest = asyncHandler(async (req, res) => {
  const exReq = await ExchangeRequest.findById(req.params.id);
  if (!exReq) throw new ApiError(404, 'Exchange request not found.');

  if (String(exReq.student) !== String(req.user.id)) {
    throw new ApiError(403, 'You can only withdraw your own exchange requests.');
  }

  if (![REQUEST_STATUSES.OPEN, REQUEST_STATUSES.MATCHED].includes(exReq.status)) {
    throw new ApiError(400, `Cannot withdraw request with status '${exReq.status}'.`);
  }

  exReq.status = REQUEST_STATUSES.WITHDRAWN;
  await exReq.save();

  // Cancel any linked pending proposals and free other cycle participants cleanly
  const linkedProposals = await ExchangeProposal.find({
    'participants.exchange_request': exReq._id,
    status: { $in: [PROPOSAL_STATUSES.PENDING_ACCEPTANCE, PROPOSAL_STATUSES.PENDING_APPROVAL] },
  });

  for (const prop of linkedProposals) {
    prop.status = PROPOSAL_STATUSES.DECLINED;
    await prop.save();

    const otherReqIds = prop.participants
      .map((p) => p.exchange_request)
      .filter((id) => String(id) !== String(exReq._id));

    await ExchangeRequest.updateMany(
      { _id: { $in: otherReqIds }, status: REQUEST_STATUSES.MATCHED },
      { $set: { status: REQUEST_STATUSES.OPEN } }
    );

    const otherStudents = prop.participants
      .map((p) => p.student)
      .filter((id) => String(id) !== String(req.user.id));

    await notifyUsers(otherStudents, {
      title: 'Swap Cycle Reopened',
      message: `Proposal ${prop.reference_code} was cancelled because a participant withdrew their request. Your request has returned to OPEN status.`,
      relatedProposalId: prop._id,
    });
  }

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.EXCHANGE_REQUEST_WITHDRAWN,
    targetType: 'ExchangeRequest',
    targetId: exReq._id,
    description: 'Student withdrew exchange request',
    req,
  });

  return res.status(200).json({ detail: 'Exchange request withdrawn successfully.', status: exReq.status });
});

const checkEligibility = asyncHandler(async (req, res) => {
  const result = await evaluateStudentEligibility(req.user.id);
  return res.status(200).json({
    eligible: result.eligible,
    errors: result.errors,
    warnings: result.warnings,
    fee_clearance: result.profile?.fee_clearance ?? false,
    has_disciplinary_hold: result.profile?.has_disciplinary_hold ?? false,
    has_active_allocation: Boolean(result.allocation),
  });
});

const validateRequest = asyncHandler(async (req, res) => {
  const exReq = await ExchangeRequest.findById(req.params.id);
  if (!exReq) throw new ApiError(404, 'Exchange request not found.');
  const elig = await evaluateStudentEligibility(exReq.student);
  return res.status(200).json({
    request_id: String(exReq._id),
    eligible: elig.eligible,
    errors: elig.errors,
  });
});

const browseRooms = asyncHandler(async (req, res) => {
  const elig = await evaluateStudentEligibility(req.user.id);
  const category = elig.profile?.hostel_category || 'BOYS';

  const hostels = await Hostel.find({ hostel_category: category, is_active: true });
  const hostelMap = new Map(hostels.map((h) => [String(h._id), h]));
  const rooms = await Room.find({
    hostel: { $in: hostels.map((h) => h._id) },
    is_active: true,
    is_available_for_exchange: true,
  }).populate('block', 'name');

  const results = rooms.map((r) => {
    const h = hostelMap.get(String(r.hostel));
    return {
      id: String(r._id),
      room: r.room_number,
      room_number: r.room_number,
      block: `${h?.code || 'H'} · ${r.block?.name || 'Block A'}`,
      block_name: r.block?.name || 'Block A',
      hostel_id: h ? String(h._id) : '',
      hostel_code: h?.code || '',
      hostel_name: h?.name || '',
      seater: `${r.capacity} Seater`,
      capacity: r.capacity,
      type: r.room_type,
      floor: `Floor ${r.floor}`,
      distance: h?.name || 'Main Campus',
    };
  });

  return res.status(200).json(paginateArray(results, req));
});

const assignRequest = asyncHandler(async (req, res) => {
  const exReq = await ExchangeRequest.findById(req.params.id);
  if (!exReq) throw new ApiError(404, 'Exchange request not found.');

  const { assigned_to, notes = '' } = req.body || {};
  let wardenUser = null;
  if (assigned_to) {
    wardenUser = await User.findOne({ email: String(assigned_to).toLowerCase() });
  }
  if (wardenUser) exReq.assigned_to = wardenUser._id;
  exReq.assignment_notes = notes;
  await exReq.save();

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.EXCHANGE_REQUEST_ASSIGNED,
    targetType: 'ExchangeRequest',
    targetId: exReq._id,
    description: `Assigned request to ${assigned_to || 'warden'} (${notes})`,
    req,
  });

  return res.status(200).json({ detail: 'Exchange request assigned successfully.' });
});

const addReviewNote = asyncHandler(async (req, res) => {
  const exReq = await ExchangeRequest.findById(req.params.id);
  if (!exReq) throw new ApiError(404, 'Exchange request not found.');
  const note = String(req.body?.note || req.body?.remarks || '').trim();
  if (!note) throw new ApiError(400, 'Review note text is required.');

  exReq.internal_notes.push({
    author: req.userDoc._id,
    author_email: req.userDoc.email,
    note,
  });
  await exReq.save();
  return res.status(200).json({ detail: 'Internal note added.', internal_notes: exReq.internal_notes });
});

const approveDirectRequest = asyncHandler(async (req, res) => {
  const { target_bed_id, remarks } = req.body || {};
  const result = await approveDirectVacantRequest({
    requestId: req.params.id,
    targetBedId: target_bed_id,
    approverUser: req.userDoc,
    remarks: remarks || 'Approved by hostel authority',
    req,
  });
  return res.status(200).json(result);
});

const rejectDirect = asyncHandler(async (req, res) => {
  const remarks = req.body?.reason || req.body?.remarks || 'Disapproved by hostel authority';
  const result = await rejectDirectRequest({
    requestId: req.params.id,
    approverUser: req.userDoc,
    remarks,
    req,
  });
  return res.status(200).json(result);
});

module.exports = {
  listRequests,
  getRequest,
  createRequest,
  withdrawRequest,
  checkEligibility,
  validateRequest,
  browseRooms,
  assignRequest,
  addReviewNote,
  approveDirectRequest,
  rejectDirect,
};
