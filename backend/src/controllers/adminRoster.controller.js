const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { paginateArray } = require('../utils/pagination');
const { parseCsvRows } = require('../utils/csv');
const AuthorizedStudent = require('../models/AuthorizedStudent');
const AuthorizedWarden = require('../models/AuthorizedWarden');
const AuthorizedIdentity = require('../models/AuthorizedIdentity');
const User = require('../models/User');
const StudentProfile = require('../models/StudentProfile');
const WardenProfile = require('../models/WardenProfile');
const RoomAllocation = require('../models/RoomAllocation');
const Hostel = require('../models/Hostel');
const { ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES, HOSTEL_CATEGORIES, GENDERS } = require('../constants/statuses');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const {
  resolveCategoryFromEligibility,
  assertBedAvailableForStudent,
  syncStudentInitialAllocation,
  deallocateStudentRoom,
} = require('../services/allocationSync.service');
const { resolveHostelsFromInputs, assertSingleWardenPerHostel } = require('../services/wardenSync.service');
const { logAudit } = require('../services/audit.service');

function serializeAuthorizedWarden(doc, hostelDocs) {
  const json = doc.toJSON();
  const details = (hostelDocs || []).map((h) => ({
    id: String(h._id),
    code: h.code,
    name: h.name,
    category: h.hostel_category,
    hostel_category: h.hostel_category,
  }));
  json.assigned_hostels = details.map((d) => d.id);
  json.assigned_hostel_details = details;
  return json;
}

async function mirrorStudentToIdentity(authStudent, actor = null) {
  await AuthorizedIdentity.findOneAndUpdate(
    { institution_id: authStudent.registration_number },
    {
      $set: {
        institution_id: authStudent.registration_number,
        full_name: authStudent.full_name || authStudent.registration_number,
        trusted_email: authStudent.email,
        role: ROLES.STUDENT,
        gender: authStudent.gender,
        eligibility_classification: authStudent.approved_eligibility,
        department: authStudent.department,
        year_of_study: authStudent.year_of_study,
        phone: authStudent.contact_number || '',
        initial_hostel_code: authStudent.initial_hostel_code,
        initial_room: authStudent.initial_room,
        initial_bed: authStudent.initial_bed,
        account_status:
          authStudent.authorization_status === 'ACTIVE'
            ? authStudent.is_registered
              ? ACCOUNT_STATUSES.ACTIVE
              : ACCOUNT_STATUSES.INVITED
            : authStudent.authorization_status,
        user: authStudent.registered_user || null,
        created_by: actor?._id || null,
      },
    },
    { upsert: true, returnDocument: 'after' }
  );
}

async function mirrorWardenToIdentity(authWarden, hostelDocs, actor = null) {
  await AuthorizedIdentity.findOneAndUpdate(
    { institution_id: authWarden.warden_id },
    {
      $set: {
        institution_id: authWarden.warden_id,
        full_name: authWarden.full_name || authWarden.warden_id,
        trusted_email: authWarden.email,
        role: authWarden.role || ROLES.WARDEN,
        phone: authWarden.phone || '',
        assigned_hostel_ids: (hostelDocs || []).map((h) => h.code),
        account_status:
          authWarden.authorization_status === 'ACTIVE'
            ? authWarden.is_registered
              ? ACCOUNT_STATUSES.ACTIVE
              : ACCOUNT_STATUSES.INVITED
            : authWarden.authorization_status,
        user: authWarden.registered_user || null,
        created_by: actor?._id || null,
      },
    },
    { upsert: true, returnDocument: 'after' }
  );
}

// ---------- AUTHORIZED STUDENTS ----------

const listAuthorizedStudents = asyncHandler(async (req, res) => {
  let query = {};

  if (req.user.role === ROLES.WARDEN) {
    const assignedCodes = (req.user.assigned_hostels || []).map((h) => h.code);
    const assignedIds = (req.user.assigned_hostels || []).map((h) => h.id);
    if (assignedCodes.length === 0) {
      return res.status(200).json(paginateArray([], req));
    }
    const activeAllocs = await RoomAllocation.find({ is_active: true }).populate({
      path: 'bed',
      populate: { path: 'room' },
    });
    const scopedStudentIds = activeAllocs
      .filter((a) => a.bed?.room?.hostel && assignedIds.includes(String(a.bed.room.hostel)))
      .map((a) => a.student);

    query = {
      $or: [
        { initial_hostel_code: { $in: assignedCodes } },
        { registered_user: { $in: scopedStudentIds } },
      ],
    };
  }

  const students = await AuthorizedStudent.find(query).sort({ created_at: -1 });
  return res.status(200).json(paginateArray(students.map((s) => s.toJSON()), req));
});

const createAuthorizedStudent = asyncHandler(async (req, res) => {
  const data = req.body;
  const regNo = data.registration_number.toUpperCase();
  const cleanEmail = data.email.toLowerCase();

  const dup = await AuthorizedStudent.findOne({
    $or: [{ registration_number: regNo }, { email: cleanEmail }],
  });
  if (dup) {
    throw new ApiError(400, `Student ${regNo} or email ${cleanEmail} is already authorized.`);
  }

  if (data.initial_hostel_code && data.initial_room) {
    await assertBedAvailableForStudent({
      hostelCode: data.initial_hostel_code,
      roomNumber: data.initial_room,
      bedNumber: data.initial_bed || 'A',
      excludeRegNo: regNo,
    });
  }

  const eligibility = data.eligibility_classification || data.approved_eligibility || HOSTEL_CATEGORIES.BOYS;
  const student = await AuthorizedStudent.create({
    registration_number: regNo,
    email: cleanEmail,
    full_name: data.full_name,
    gender: data.gender || GENDERS.MALE,
    approved_eligibility: eligibility,
    department: data.department || '',
    year_of_study: data.year_of_study || 1,
    contact_number: data.contact_number || data.phone || '',
    initial_hostel_code: data.initial_hostel_code || '',
    initial_room: data.initial_room || '',
    initial_bed: data.initial_bed || (data.initial_room ? 'A' : ''),
    authorization_status: data.authorization_status || ACCOUNT_STATUSES.ACTIVE,
    authorized_by: req.userDoc._id,
  });

  // Check if registered user exists (e.g., created separately) and sync room
  const existingUser = await User.findOne({ registration_number: regNo });
  if (existingUser) {
    student.is_registered = true;
    student.registered_user = existingUser._id;
    await student.save();
    if (student.initial_hostel_code && student.initial_room) {
      await syncStudentInitialAllocation({
        user: existingUser,
        hostelCode: student.initial_hostel_code,
        roomNumber: student.initial_room,
        bedNumber: student.initial_bed || 'A',
        category: resolveCategoryFromEligibility(eligibility, student.gender),
      });
    }
  }

  await mirrorStudentToIdentity(student, req.userDoc);
  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_AUTHORIZED,
    targetType: 'AuthorizedStudent',
    targetId: student._id,
    description: `Pre-authorized student ${regNo}`,
    req,
  });

  return res.status(201).json(student.toJSON());
});

const updateAuthorizedStudent = asyncHandler(async (req, res) => {
  const student = await AuthorizedStudent.findById(req.params.id);
  if (!student) {
    throw new ApiError(404, 'Authorized student record not found.');
  }

  const data = req.body;
  const nextHostel = data.initial_hostel_code ?? student.initial_hostel_code;
  const nextRoom = data.initial_room ?? student.initial_room;
  const nextBed = data.initial_bed ?? student.initial_bed;

  if (nextHostel && nextRoom && (data.initial_hostel_code !== undefined || data.initial_room !== undefined || data.initial_bed !== undefined)) {
    await assertBedAvailableForStudent({
      hostelCode: nextHostel,
      roomNumber: nextRoom,
      bedNumber: nextBed || 'A',
      excludeStudentId: student.registered_user,
      excludeRegNo: student.registration_number,
    });
  }

  Object.assign(student, {
    ...(data.full_name !== undefined ? { full_name: data.full_name } : {}),
    ...(data.email !== undefined ? { email: data.email.toLowerCase() } : {}),
    ...(data.gender !== undefined ? { gender: data.gender } : {}),
    ...(data.approved_eligibility !== undefined ? { approved_eligibility: data.approved_eligibility } : {}),
    ...(data.department !== undefined ? { department: data.department } : {}),
    ...(data.year_of_study !== undefined ? { year_of_study: data.year_of_study } : {}),
    ...(data.contact_number !== undefined ? { contact_number: data.contact_number } : {}),
    ...(data.initial_hostel_code !== undefined ? { initial_hostel_code: data.initial_hostel_code } : {}),
    ...(data.initial_room !== undefined ? { initial_room: data.initial_room } : {}),
    ...(data.initial_bed !== undefined ? { initial_bed: data.initial_bed } : {}),
    ...(data.authorization_status !== undefined ? { authorization_status: data.authorization_status } : {}),
  });
  await student.save();

  if (student.registered_user) {
    const linkedUser = await User.findById(student.registered_user);
    if (linkedUser) {
      if (data.authorization_status === 'SUSPENDED' || data.authorization_status === 'REVOKED') {
        linkedUser.account_status = data.authorization_status;
        linkedUser.session_version = (linkedUser.session_version || 1) + 1;
        await linkedUser.save();
      } else if (data.authorization_status === 'ACTIVE' && linkedUser.account_status !== 'ACTIVE') {
        linkedUser.account_status = 'ACTIVE';
        await linkedUser.save();
      }

      if (data.approved_eligibility) {
        await StudentProfile.updateOne(
          { user: linkedUser._id },
          { $set: { hostel_category: data.approved_eligibility } }
        );
      }

      if (student.initial_hostel_code && student.initial_room) {
        await syncStudentInitialAllocation({
          user: linkedUser,
          hostelCode: student.initial_hostel_code,
          roomNumber: student.initial_room,
          bedNumber: student.initial_bed || 'A',
          category: student.approved_eligibility,
        });
      }
    }
  }

  await mirrorStudentToIdentity(student, req.userDoc);
  return res.status(200).json(student.toJSON());
});

const deleteAuthorizedStudent = asyncHandler(async (req, res) => {
  const student = await AuthorizedStudent.findById(req.params.id);
  if (!student) {
    throw new ApiError(404, 'Authorized student record not found.');
  }

  if (student.registered_user) {
    await RoomAllocation.updateMany(
      { student: student.registered_user, is_active: true },
      { $set: { is_active: false, released_at: new Date() } }
    );
    await User.updateOne(
      { _id: student.registered_user },
      { $set: { account_status: ACCOUNT_STATUSES.REVOKED, is_active: false }, $inc: { session_version: 1 } }
    );
  }
  await AuthorizedIdentity.deleteOne({ institution_id: student.registration_number });
  await AuthorizedStudent.deleteOne({ _id: student._id });

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_DELETED,
    targetType: 'AuthorizedStudent',
    targetId: student.registration_number,
    description: `Removed pre-authorization for student ${student.registration_number}`,
    req,
  });

  return res.status(204).send();
});

const deallocateAuthorizedStudentRoom = asyncHandler(async (req, res) => {
  const student = await AuthorizedStudent.findById(req.params.id);
  if (!student) {
    throw new ApiError(404, 'Authorized student not found.');
  }
  const linkedUser = student.registered_user ? await User.findById(student.registered_user) : null;
  const authIdentity = await AuthorizedIdentity.findOne({ institution_id: student.registration_number });

  await deallocateStudentRoom({
    studentUser: linkedUser,
    authStudent: student,
    authIdentity,
    actor: req.userDoc,
    reason: req.body?.reason || 'Deallocated by Admin',
    req,
  });

  return res.status(200).json({
    detail: `Room deallocated successfully for ${student.registration_number}.`,
    student: student.toJSON(),
  });
});

const importAuthorizedStudents = asyncHandler(async (req, res) => {
  const csvText = req.body?.csv_text || (req.file ? req.file.buffer.toString('utf8') : '');
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    throw new ApiError(400, 'No valid CSV rows found.');
  }

  let created_count = 0;
  let updated_count = 0;
  let skipped_count = 0;
  const errors = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const regNo = String(row.registration_number || row.reg_no || '').trim().toUpperCase();
    const email = String(row.email || row.trusted_email || '').trim().toLowerCase();

    if (!regNo || !email || !email.includes('@')) {
      skipped_count += 1;
      errors.push(`Row ${i + 2}: missing valid registration_number or email.`);
      continue;
    }

    const gender = String(row.gender || 'MALE').trim().toUpperCase();
    const eligibility = String(row.approved_eligibility || row.eligibility || (gender === 'FEMALE' ? 'GIRLS' : 'BOYS')).trim().toUpperCase();
    const fullName = row.full_name || row.name || regNo;
    const initialHostelCode = String(row.initial_hostel_code || row.hostel_code || '').trim().toUpperCase();
    const initialRoom = String(row.initial_room || row.room_number || '').trim();
    const initialBed = String(row.initial_bed || row.bed_number || (initialRoom ? 'A' : '')).trim().toUpperCase();

    try {
      const existing = await AuthorizedStudent.findOne({ registration_number: regNo });
      if (existing) {
        existing.email = email;
        existing.full_name = fullName;
        existing.gender = ['MALE', 'FEMALE', 'OTHER'].includes(gender) ? gender : 'MALE';
        existing.approved_eligibility = ['BOYS', 'GIRLS'].includes(eligibility) ? eligibility : 'BOYS';
        if (row.department) existing.department = row.department;
        if (row.year_of_study || row.year) existing.year_of_study = Number(row.year_of_study || row.year) || 1;
        await existing.save();
        await mirrorStudentToIdentity(existing, req.userDoc);
        updated_count += 1;
      } else {
        if (initialHostelCode && initialRoom) {
          await assertBedAvailableForStudent({
            hostelCode: initialHostelCode,
            roomNumber: initialRoom,
            bedNumber: initialBed || 'A',
            excludeRegNo: regNo,
          });
        }
        const created = await AuthorizedStudent.create({
          registration_number: regNo,
          email,
          full_name: fullName,
          gender: ['MALE', 'FEMALE', 'OTHER'].includes(gender) ? gender : 'MALE',
          approved_eligibility: ['BOYS', 'GIRLS'].includes(eligibility) ? eligibility : 'BOYS',
          department: row.department || '',
          year_of_study: Number(row.year_of_study || row.year) || 1,
          initial_hostel_code: initialHostelCode,
          initial_room: initialRoom,
          initial_bed: initialBed,
          authorized_by: req.userDoc._id,
        });
        await mirrorStudentToIdentity(created, req.userDoc);
        created_count += 1;
      }
    } catch (err) {
      skipped_count += 1;
      errors.push(`Row ${i + 2} (${regNo}): ${err.detail || err.message}`);
    }
  }

  return res.status(200).json({
    created_count,
    updated_count,
    skipped_count,
    errors,
    detail: `Imported ${created_count} created, ${updated_count} updated, ${skipped_count} skipped.`,
  });
});

// ---------- AUTHORIZED WARDENS ----------

const listAuthorizedWardens = asyncHandler(async (req, res) => {
  const wardens = await AuthorizedWarden.find({}).populate('assigned_hostels').sort({ created_at: -1 });
  return res.status(200).json(paginateArray(wardens.map((w) => serializeAuthorizedWarden(w, w.assigned_hostels)), req));
});

const createAuthorizedWarden = asyncHandler(async (req, res) => {
  const data = req.body;
  const wardenId = data.warden_id.toUpperCase();
  const email = data.email.toLowerCase();

  const dup = await AuthorizedWarden.findOne({ $or: [{ warden_id: wardenId }, { email }] });
  if (dup) {
    throw new ApiError(400, `Warden ID '${wardenId}' or email '${email}' is already authorized.`);
  }

  const hostels = await resolveHostelsFromInputs(data.assigned_hostels || data.assigned_hostel_ids || []);
  await assertSingleWardenPerHostel({
    hostels,
    role: data.role || ROLES.WARDEN,
    excludeWardenId: wardenId,
    excludeEmail: email,
  });

  const warden = await AuthorizedWarden.create({
    warden_id: wardenId,
    email,
    full_name: data.full_name || wardenId,
    role: data.role || ROLES.WARDEN,
    phone: data.phone || '',
    assigned_hostels: hostels.map((h) => h._id),
    authorization_status: data.authorization_status || ACCOUNT_STATUSES.ACTIVE,
    authorized_by: req.userDoc._id,
  });

  await mirrorWardenToIdentity(warden, hostels, req.userDoc);
  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_AUTHORIZED,
    targetType: 'AuthorizedWarden',
    targetId: warden._id,
    description: `Pre-authorized ${warden.role} ${wardenId}`,
    req,
  });

  return res.status(201).json(serializeAuthorizedWarden(warden, hostels));
});

const updateAuthorizedWarden = asyncHandler(async (req, res) => {
  const warden = await AuthorizedWarden.findById(req.params.id);
  if (!warden) {
    throw new ApiError(404, 'Authorized warden record not found.');
  }

  const data = req.body;
  const nextRole = data.role || warden.role;
  let hostelDocs = await Hostel.find({ _id: { $in: warden.assigned_hostels || [] } });

  if (data.assigned_hostels !== undefined || data.assigned_hostel_ids !== undefined) {
    hostelDocs = await resolveHostelsFromInputs(data.assigned_hostels ?? data.assigned_hostel_ids);
    await assertSingleWardenPerHostel({
      hostels: hostelDocs,
      role: nextRole,
      excludeWardenId: warden.warden_id,
      excludeEmail: warden.email,
    });
    warden.assigned_hostels = hostelDocs.map((h) => h._id);
  }

  if (data.full_name !== undefined) warden.full_name = data.full_name;
  if (data.phone !== undefined) warden.phone = data.phone;
  if (data.role !== undefined) warden.role = data.role;
  if (data.authorization_status !== undefined) warden.authorization_status = data.authorization_status;
  await warden.save();

  if (warden.registered_user) {
    await WardenProfile.updateOne(
      { user: warden.registered_user },
      { $set: { assigned_hostels: warden.assigned_hostels } }
    );
    if (data.authorization_status === 'SUSPENDED' || data.authorization_status === 'REVOKED') {
      await User.updateOne(
        { _id: warden.registered_user },
        { $set: { account_status: data.authorization_status }, $inc: { session_version: 1 } }
      );
    } else if (data.authorization_status === 'ACTIVE') {
      await User.updateOne(
        { _id: warden.registered_user },
        { $set: { account_status: ACCOUNT_STATUSES.ACTIVE } }
      );
    }
  }

  await mirrorWardenToIdentity(warden, hostelDocs, req.userDoc);
  return res.status(200).json(serializeAuthorizedWarden(warden, hostelDocs));
});

const unassignAuthorizedWardenHostel = asyncHandler(async (req, res) => {
  const warden = await AuthorizedWarden.findById(req.params.id);
  if (!warden) {
    throw new ApiError(404, 'Authorized warden record not found.');
  }

  const targetVal = req.body?.hostel_id || req.body?.hostel_code || req.body?.hostel;
  const targets = await resolveHostelsFromInputs([targetVal]);
  const removeIds = new Set(targets.map((h) => String(h._id)));

  warden.assigned_hostels = (warden.assigned_hostels || []).filter((id) => !removeIds.has(String(id)));
  await warden.save();

  const remainingHostels = await Hostel.find({ _id: { $in: warden.assigned_hostels } });
  if (warden.registered_user) {
    await WardenProfile.updateOne(
      { user: warden.registered_user },
      { $set: { assigned_hostels: warden.assigned_hostels } }
    );
  }
  await mirrorWardenToIdentity(warden, remainingHostels, req.userDoc);

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.HOSTEL_UNASSIGNED,
    targetType: 'AuthorizedWarden',
    targetId: warden._id,
    description: `Unassigned hostel '${targetVal}' from warden ${warden.warden_id}`,
    req,
  });

  return res.status(200).json(serializeAuthorizedWarden(warden, remainingHostels));
});

const deleteAuthorizedWarden = asyncHandler(async (req, res) => {
  const warden = await AuthorizedWarden.findById(req.params.id);
  if (!warden) {
    throw new ApiError(404, 'Authorized warden record not found.');
  }

  if (warden.registered_user) {
    await WardenProfile.updateOne({ user: warden.registered_user }, { $set: { assigned_hostels: [] } });
    await User.updateOne(
      { _id: warden.registered_user },
      { $set: { account_status: ACCOUNT_STATUSES.REVOKED, is_active: false }, $inc: { session_version: 1 } }
    );
  }
  await AuthorizedIdentity.deleteOne({ institution_id: warden.warden_id });
  await AuthorizedWarden.deleteOne({ _id: warden._id });

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_DELETED,
    targetType: 'AuthorizedWarden',
    targetId: warden.warden_id,
    description: `Removed pre-authorization for warden ${warden.warden_id}`,
    req,
  });

  return res.status(204).send();
});

const importAuthorizedWardens = asyncHandler(async (req, res) => {
  const rows = parseCsvRows(req.body?.csv_text || '');
  if (rows.length === 0) {
    throw new ApiError(400, 'No valid CSV rows found.');
  }
  let created_count = 0;
  let updated_count = 0;
  let skipped_count = 0;
  const errors = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const wId = String(row.warden_id || '').trim().toUpperCase();
    const email = String(row.email || '').trim().toLowerCase();
    if (!wId || !email || !email.includes('@')) {
      skipped_count += 1;
      errors.push(`Row ${i + 2}: missing warden_id or email.`);
      continue;
    }

    const hostelCodes = String(row.assigned_hostels || row.hostel_codes || '')
      .split(/[|;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const hostels = await resolveHostelsFromInputs(hostelCodes);
    const role = String(row.role || 'WARDEN').trim().toUpperCase() === 'CHIEF_WARDEN' ? ROLES.CHIEF_WARDEN : ROLES.WARDEN;

    try {
      await assertSingleWardenPerHostel({ hostels, role, excludeWardenId: wId, excludeEmail: email });
      const existing = await AuthorizedWarden.findOne({ warden_id: wId });
      if (existing) {
        existing.email = email;
        existing.full_name = row.full_name || row.name || existing.full_name;
        existing.role = role;
        if (hostels.length) existing.assigned_hostels = hostels.map((h) => h._id);
        await existing.save();
        await mirrorWardenToIdentity(existing, hostels, req.userDoc);
        updated_count += 1;
      } else {
        const created = await AuthorizedWarden.create({
          warden_id: wId,
          email,
          full_name: row.full_name || row.name || wId,
          role,
          phone: row.phone || '',
          assigned_hostels: hostels.map((h) => h._id),
          authorized_by: req.userDoc._id,
        });
        await mirrorWardenToIdentity(created, hostels, req.userDoc);
        created_count += 1;
      }
    } catch (err) {
      skipped_count += 1;
      errors.push(`Row ${i + 2} (${wId}): ${err.detail || err.message}`);
    }
  }

  return res.status(200).json({ created_count, updated_count, skipped_count, errors });
});

module.exports = {
  listAuthorizedStudents,
  createAuthorizedStudent,
  updateAuthorizedStudent,
  deleteAuthorizedStudent,
  deallocateAuthorizedStudentRoom,
  importAuthorizedStudents,
  listAuthorizedWardens,
  createAuthorizedWarden,
  updateAuthorizedWarden,
  unassignAuthorizedWardenHostel,
  deleteAuthorizedWarden,
  importAuthorizedWardens,
};
