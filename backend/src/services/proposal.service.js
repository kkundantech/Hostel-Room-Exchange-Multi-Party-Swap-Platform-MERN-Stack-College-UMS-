const ApiError = require('../utils/apiError');
const ExchangeProposal = require('../models/ExchangeProposal');
const ExchangeRequest = require('../models/ExchangeRequest');
const StudentProfile = require('../models/StudentProfile');
const WardenProfile = require('../models/WardenProfile');
const User = require('../models/User');
const Bed = require('../models/Bed');
const { ROLES } = require('../constants/roles');
const { PROPOSAL_STATUSES, REQUEST_STATUSES } = require('../constants/statuses');
const { AUDIT_ACTIONS, NOTIFICATION_TYPES } = require('../constants/auditActions');
const { logAudit } = require('./audit.service');
const { notifyUsers } = require('./notification.service');

async function serializeProposal(proposalDoc) {
  const json = typeof proposalDoc.toJSON === 'function' ? proposalDoc.toJSON() : { ...proposalDoc };
  const parts = proposalDoc.participants || [];

  const studentIds = [...new Set(parts.map((p) => String(p.student)))];
  const bedIds = [...new Set(parts.flatMap((p) => [String(p.current_bed), String(p.proposed_bed)]))];

  const [users, profiles, beds] = await Promise.all([
    User.find({ _id: { $in: studentIds } }).select('first_name last_name email username registration_number'),
    StudentProfile.find({ user: { $in: studentIds } }).select('user roll_number gender hostel_category'),
    Bed.find({ _id: { $in: bedIds } }).populate({
      path: 'room',
      populate: [{ path: 'hostel' }, { path: 'block' }],
    }),
  ]);

  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const profileMap = new Map(profiles.map((p) => [String(p.user), p]));
  const bedMap = new Map(beds.map((b) => [String(b._id), b]));

  json.participants = parts.map((p) => {
    const sId = String(p.student);
    const u = userMap.get(sId);
    const prof = profileMap.get(sId);
    const curBed = bedMap.get(String(p.current_bed));
    const propBed = bedMap.get(String(p.proposed_bed));

    const studentObj = u
      ? {
          id: sId,
          first_name: u.first_name,
          last_name: u.last_name,
          full_name: `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.email,
          email: u.email,
          username: u.username,
          registration_number: u.registration_number || prof?.roll_number || '',
          student_profile: prof ? prof.toJSON() : null,
        }
      : { id: sId };

    const pStatus = p.declined ? 'DECLINED' : p.accepted ? 'ACCEPTED' : 'PENDING';
    return {
      step_order: p.step_order,
      student: studentObj,
      student_id: sId,
      student_name: studentObj.full_name || studentObj.email || 'Student',
      student_email: studentObj.email || '',
      exchange_request: String(p.exchange_request),
      current_bed: curBed
        ? {
            id: String(curBed._id),
            bed_number: curBed.bed_number,
            room: curBed.room
              ? {
                  id: String(curBed.room._id),
                  room_number: curBed.room.room_number,
                  hostel: curBed.room.hostel
                    ? {
                        id: String(curBed.room.hostel._id),
                        code: curBed.room.hostel.code,
                        name: curBed.room.hostel.name,
                      }
                    : null,
                }
              : null,
          }
        : String(p.current_bed),
      proposed_bed: propBed
        ? {
            id: String(propBed._id),
            bed_number: propBed.bed_number,
            room: propBed.room
              ? {
                  id: String(propBed.room._id),
                  room_number: propBed.room.room_number,
                  hostel: propBed.room.hostel
                    ? {
                        id: String(propBed.room.hostel._id),
                        code: propBed.room.hostel.code,
                        name: propBed.room.hostel.name,
                      }
                    : null,
                }
              : null,
          }
        : String(p.proposed_bed),
      current_bed_label: p.current_bed_label,
      proposed_bed_label: p.proposed_bed_label,
      accepted: Boolean(p.accepted),
      declined: Boolean(p.declined),
      status: pStatus,
      responded_at: p.responded_at,
      comments: p.comments || '',
    };
  });

  return json;
}

async function getProposalHostelIds(proposalDoc) {
  const bedIds = (proposalDoc.participants || []).flatMap((p) => [p.current_bed, p.proposed_bed]);
  const beds = await Bed.find({ _id: { $in: bedIds } }).populate('room', 'hostel');
  const hostelIds = new Set();
  for (const b of beds) {
    if (b.room?.hostel) {
      hostelIds.add(String(b.room.hostel));
    }
  }
  return hostelIds;
}

async function listScopedProposals(user) {
  let proposals = await ExchangeProposal.find({}).sort({ created_at: -1 });

  if (user.role === ROLES.STUDENT) {
    proposals = proposals.filter((p) =>
      p.participants.some((part) => String(part.student) === String(user.id))
    );
  } else if (user.role === ROLES.WARDEN) {
    const allowedIds = new Set((user.assigned_hostels || []).map((h) => String(h.id)));
    const filtered = [];
    for (const p of proposals) {
      const hIds = await getProposalHostelIds(p);
      if ([...hIds].some((id) => allowedIds.has(id))) {
        filtered.push(p);
      }
    }
    proposals = filtered;
  }

  return Promise.all(proposals.map(serializeProposal));
}

async function respondToProposal({ proposalId, user, accepted, comments = '', req = null }) {
  const proposal = await ExchangeProposal.findById(proposalId);
  if (!proposal) {
    throw new ApiError(404, 'Exchange proposal not found.');
  }

  if (proposal.status !== PROPOSAL_STATUSES.PENDING_ACCEPTANCE) {
    throw new ApiError(400, `Cannot respond to a proposal in '${proposal.status}' status.`);
  }

  if (proposal.expires_at && proposal.expires_at.getTime() < Date.now()) {
    proposal.status = PROPOSAL_STATUSES.EXPIRED;
    await proposal.save();
    await ExchangeRequest.updateMany(
      { _id: { $in: proposal.participants.map((p) => p.exchange_request) }, status: REQUEST_STATUSES.MATCHED },
      { $set: { status: REQUEST_STATUSES.OPEN } }
    );
    throw new ApiError(400, 'This exchange proposal has expired.');
  }

  const partIndex = proposal.participants.findIndex(
    (p) => String(p.student) === String(user.id)
  );
  if (partIndex === -1) {
    throw new ApiError(403, 'You are not a participant in this exchange cycle.');
  }

  const participant = proposal.participants[partIndex];
  if (participant.accepted || participant.declined) {
    throw new ApiError(400, 'You have already submitted your decision for this proposal.');
  }

  participant.accepted = Boolean(accepted);
  participant.declined = !accepted;
  participant.responded_at = new Date();
  participant.comments = comments || '';

  const allStudentIds = proposal.participants.map((p) => p.student);

  if (!accepted) {
    proposal.status = PROPOSAL_STATUSES.DECLINED;
    await proposal.save();

    // Release matched requests back to OPEN so others can rematch immediately
    const reqIds = proposal.participants.map((p) => p.exchange_request);
    await ExchangeRequest.updateMany(
      { _id: { $in: reqIds }, status: REQUEST_STATUSES.MATCHED },
      { $set: { status: REQUEST_STATUSES.OPEN } }
    );

    await notifyUsers(
      allStudentIds.filter((id) => String(id) !== String(user.id)),
      {
        notificationType: NOTIFICATION_TYPES.PROPOSAL_DECLINED,
        title: 'Swap Cycle Declined',
        message: `Proposal ${proposal.reference_code} was declined by a participant. Your request has been reopened for new matches.`,
        relatedProposalId: proposal._id,
      }
    );
  } else {
    const everyoneAccepted = proposal.participants.every((p) => p.accepted && !p.declined);
    if (everyoneAccepted) {
      proposal.status = PROPOSAL_STATUSES.PENDING_APPROVAL;
      await proposal.save();

      // Notify scoped wardens
      const hostelIds = await getProposalHostelIds(proposal);
      const wardens = await WardenProfile.find({
        assigned_hostels: { $in: [...hostelIds] },
      }).select('user');
      const chiefWardens = await User.find({
        role: { $in: [ROLES.CHIEF_WARDEN, ROLES.HOSTEL_ADMIN] },
        account_status: 'ACTIVE',
      }).select('_id');

      const authorityIds = [
        ...wardens.map((w) => w.user),
        ...chiefWardens.map((cw) => cw._id),
      ];

      await notifyUsers(authorityIds, {
        notificationType: NOTIFICATION_TYPES.PROPOSAL_ACCEPTED,
        title: 'Swap Cycle Ready for Warden Approval',
        message: `All ${proposal.cycle_length} participants accepted proposal ${proposal.reference_code}. Awaiting hostel authority approval.`,
        relatedProposalId: proposal._id,
      });
    } else {
      await proposal.save();
    }
  }

  await logAudit({
    actor: user,
    action: AUDIT_ACTIONS.PROPOSAL_RESPONDED,
    targetType: 'ExchangeProposal',
    targetId: proposal._id,
    description: `Student ${accepted ? 'accepted' : 'declined'} proposal ${proposal.reference_code}`,
    metadata: { accepted, status: proposal.status },
    req,
  });

  return serializeProposal(proposal);
}

module.exports = {
  serializeProposal,
  getProposalHostelIds,
  listScopedProposals,
  respondToProposal,
};
