const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { paginateArray } = require('../utils/pagination');
const { toCsvString } = require('../utils/csv');
const TransferRecord = require('../models/TransferRecord');
const StudentProfile = require('../models/StudentProfile');
const { ROLES } = require('../constants/roles');
const { generateTransferLetterPdfBuffer } = require('../services/pdf.service');

async function getScopedTransfers(user) {
  const query = {};
  if (user.role === ROLES.STUDENT) {
    query.student = user.id;
  }

  let docs = await TransferRecord.find(query)
    .populate('student', 'email first_name last_name registration_number username')
    .populate('approved_by', 'email first_name last_name')
    .populate('proposal', 'reference_code cycle_length')
    .populate({ path: 'old_bed', populate: { path: 'room', select: 'hostel' } })
    .populate({ path: 'new_bed', populate: { path: 'room', select: 'hostel' } })
    .sort({ transferred_at: -1 });

  if (user.role === ROLES.WARDEN) {
    const allowed = new Set((user.assigned_hostels || []).map((h) => h.id));
    docs = docs.filter((t) => {
      const oldH = t.old_bed?.room?.hostel ? String(t.old_bed.room.hostel) : null;
      const newH = t.new_bed?.room?.hostel ? String(t.new_bed.room.hostel) : null;
      return (oldH && allowed.has(oldH)) || (newH && allowed.has(newH));
    });
  }

  return docs;
}

function serializeTransferRecord(t) {
  const student = t.student;
  const approver = t.approved_by;
  const proposal = t.proposal;
  const studentName = student
    ? `${student.first_name || ''} ${student.last_name || ''}`.trim() || student.email
    : 'Student';

  return {
    id: String(t._id),
    old_bed: String(t.old_bed?._id || t.old_bed),
    new_bed: String(t.new_bed?._id || t.new_bed),
    old_bed_label: t.old_bed_label,
    new_bed_label: t.new_bed_label,
    // Compatibility aliases expected by TransfersPage.jsx & StudentHistoryPage.jsx
    from_bed_label: t.old_bed_label,
    to_bed_label: t.new_bed_label,
    transfer_type: t.transfer_type,
    transferred_at: t.transferred_at,
    proposal: proposal && typeof proposal === 'object'
      ? {
          id: String(proposal._id),
          reference_code: proposal.reference_code,
          cycle_length: proposal.cycle_length,
        }
      : null,
    student: student && typeof student === 'object'
      ? {
          id: String(student._id),
          email: student.email,
          first_name: student.first_name,
          last_name: student.last_name,
          full_name: studentName,
          registration_number: student.registration_number,
          student_profile: {
            roll_number: student.registration_number,
            registration_number: student.registration_number,
          },
        }
      : String(t.student),
    approved_by_name: approver
      ? `${approver.first_name || ''} ${approver.last_name || ''}`.trim() || approver.email
      : 'Hostel Authority',
  };
}

const listTransfers = asyncHandler(async (req, res) => {
  const docs = await getScopedTransfers(req.user);
  return res.status(200).json(paginateArray(docs.map(serializeTransferRecord), req));
});

const downloadTransferLetter = asyncHandler(async (req, res) => {
  const transfer = await TransferRecord.findById(req.params.id)
    .populate('student', 'email first_name last_name registration_number')
    .populate('approved_by', 'email first_name last_name')
    .populate('proposal', 'reference_code cycle_length')
    .populate({ path: 'old_bed', populate: { path: 'room', select: 'hostel' } })
    .populate({ path: 'new_bed', populate: { path: 'room', select: 'hostel' } });

  if (!transfer) {
    throw new ApiError(404, 'Transfer record not found.');
  }

  if (req.user.role === ROLES.STUDENT && String(transfer.student?._id || transfer.student) !== String(req.user.id)) {
    throw new ApiError(403, 'You can only download your own transfer letter.');
  }
  if (req.user.role === ROLES.WARDEN) {
    const allowed = new Set((req.user.assigned_hostels || []).map((h) => h.id));
    const oldH = transfer.old_bed?.room?.hostel ? String(transfer.old_bed.room.hostel) : null;
    const newH = transfer.new_bed?.room?.hostel ? String(transfer.new_bed.room.hostel) : null;
    if ((!oldH || !allowed.has(oldH)) && (!newH || !allowed.has(newH))) {
      throw new ApiError(403, 'This transfer is outside your assigned hostel scope.');
    }
  }

  const profile = await StudentProfile.findOne({ user: transfer.student?._id || transfer.student });
  const pdfBuffer = await generateTransferLetterPdfBuffer({
    transfer,
    student: transfer.student,
    studentProfile: profile,
    approver: transfer.approved_by,
    proposalRef: transfer.proposal?.reference_code,
  });

  const safeId = String(transfer._id).replace(/[^a-zA-Z0-9_-]/g, '');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="transfer_letter_${safeId}.pdf"`);
  return res.status(200).send(pdfBuffer);
});

const exportTransfersCsv = asyncHandler(async (req, res) => {
  const docs = await getScopedTransfers(req.user);
  const headers = [
    'Transfer ID',
    'Date',
    'Student Name',
    'Registration Number',
    'Student Email',
    'From Bed',
    'To Bed',
    'Transfer Type',
    'Proposal Ref',
    'Approved By',
  ];

  const rows = docs.map((t) => {
    const s = t.student;
    const name = s ? `${s.first_name || ''} ${s.last_name || ''}`.trim() || s.email : '';
    const approverName = t.approved_by
      ? `${t.approved_by.first_name || ''} ${t.approved_by.last_name || ''}`.trim() || t.approved_by.email
      : 'Authority';
    return [
      String(t._id),
      t.transferred_at ? new Date(t.transferred_at).toISOString() : '',
      name,
      s?.registration_number || '',
      s?.email || '',
      t.old_bed_label,
      t.new_bed_label,
      t.transfer_type,
      t.proposal?.reference_code || 'DIRECT',
      approverName,
    ];
  });

  const csvBody = toCsvString(headers, rows);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="hostelswap_transfers.csv"');
  return res.status(200).send(csvBody);
});

module.exports = {
  listTransfers,
  downloadTransferLetter,
  exportTransfersCsv,
};
