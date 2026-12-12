const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { paginateArray } = require('../utils/pagination');
const { parseCsvRows } = require('../utils/csv');
const { maskEmail } = require('../utils/crypto');
const AuthorizedIdentity = require('../models/AuthorizedIdentity');
const AuthorizedStudent = require('../models/AuthorizedStudent');
const AuthorizedWarden = require('../models/AuthorizedWarden');
const User = require('../models/User');
const StudentProfile = require('../models/StudentProfile');
const WardenProfile = require('../models/WardenProfile');
const AuditEntry = require('../models/AuditEntry');
const ExchangeProposal = require('../models/ExchangeProposal');
const RoomAllocation = require('../models/RoomAllocation');
const { ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES, OTP_PURPOSES, GENDERS, HOSTEL_CATEGORIES } = require('../constants/statuses');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const { issueOtpChallenge } = require('../services/otp.service');
const {
  resolveCategoryFromEligibility,
  assertBedAvailableForStudent,
  syncStudentInitialAllocation,
  deallocateStudentRoom,
} = require('../services/allocationSync.service');
const { resolveHostelsFromInputs, assertSingleWardenPerHostel } = require('../services/wardenSync.service');
const { logAudit } = require('../services/audit.service');

function serializeIdentity(doc) {
  const json = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  const accStatus = json.account_status || ACCOUNT_STATUSES.INVITED;
  let activationStatus = 'INVITED';
  if (accStatus === ACCOUNT_STATUSES.ACTIVE) activationStatus = 'ACTIVE';
  else if (accStatus === ACCOUNT_STATUSES.PENDING_VERIFICATION) activationStatus = 'PENDING_ACTIVATION';
  else if (accStatus === ACCOUNT_STATUSES.SUSPENDED) activationStatus = 'SUSPENDED';
  else if (accStatus === ACCOUNT_STATUSES.REVOKED) activationStatus = 'REVOKED';

  const authorizationStatus =
    accStatus === ACCOUNT_STATUSES.SUSPENDED
      ? 'SUSPENDED'
      : accStatus === ACCOUNT_STATUSES.REVOKED
        ? 'REVOKED'
        : 'ACTIVE';

  return {
    ...json,
    name: json.full_name || '',
    masked_email: maskEmail(json.trusted_email || ''),
    activation_status: activationStatus,
    authorization_status: authorizationStatus,
  };
}

const listIdentities = asyncHandler(async (req, res) => {
  const { role, status, activation_status, authorization_status, search } = req.query;
  const query = {};
  if (role && role !== 'ALL') query.role = role.toUpperCase();
  const rawStatus = activation_status || status;
  if (rawStatus && rawStatus !== 'ALL') {
    const cleanStatus = rawStatus.toUpperCase();
    query.account_status =
      cleanStatus === 'PENDING_ACTIVATION' ? ACCOUNT_STATUSES.PENDING_VERIFICATION : cleanStatus;
  }
  if (authorization_status && authorization_status !== 'ALL') {
    const cleanAuth = authorization_status.toUpperCase();
    if (cleanAuth === 'ACTIVE') {
      query.account_status = { $nin: [ACCOUNT_STATUSES.SUSPENDED, ACCOUNT_STATUSES.REVOKED] };
    } else {
      query.account_status = cleanAuth;
    }
  }
  if (search) {
    const q = String(search).trim();
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [
      { institution_id: regex },
      { full_name: regex },
      { trusted_email: regex },
    ];
  }

  const list = await AuthorizedIdentity.find(query).sort({ created_at: -1 });
  return res.status(200).json(paginateArray(list.map((d) => serializeIdentity(d)), req));
});

const getIdentity = asyncHandler(async (req, res) => {
  const identity = await AuthorizedIdentity.findById(req.params.id);
  if (!identity) {
    throw new ApiError(404, 'Authorized identity not found.');
  }
  return res.status(200).json(serializeIdentity(identity));
});

const addStudentIdentity = asyncHandler(async (req, res) => {
  const data = { ...req.body };
  if (data.name !== undefined && data.full_name === undefined) {
    data.full_name = data.name;
  }
  const regNo = data.registration_number.toUpperCase();
  const email = data.email.toLowerCase();

  const existing = await AuthorizedIdentity.findOne({
    $or: [{ institution_id: regNo }, { trusted_email: email }],
  });
  if (existing) {
    throw new ApiError(400, `Identity ${regNo} or email ${email} is already registered.`);
  }

  if (data.initial_hostel_code && data.initial_room) {
    await assertBedAvailableForStudent({
      hostelCode: data.initial_hostel_code,
      roomNumber: data.initial_room,
      bedNumber: data.initial_bed || 'A',
      excludeRegNo: regNo,
    });
  }

  const eligibility =
    data.eligibility_classification ||
    data.approved_eligibility ||
    resolveCategoryFromEligibility(null, data.gender);

  const identity = await AuthorizedIdentity.create({
    institution_id: regNo,
    full_name: data.full_name || regNo,
    trusted_email: email,
    role: ROLES.STUDENT,
    gender: data.gender || GENDERS.MALE,
    eligibility_classification: eligibility,
    department: data.department || '',
    year_of_study: data.year_of_study || 1,
    initial_hostel_code: data.initial_hostel_code || '',
    initial_room: data.initial_room || '',
    initial_bed: data.initial_bed || (data.initial_room ? 'A' : ''),
    account_status: ACCOUNT_STATUSES.INVITED,
    created_by: req.userDoc._id,
  });

  await AuthorizedStudent.updateOne(
    { registration_number: regNo },
    {
      $setOnInsert: {
        registration_number: regNo,
        email,
        full_name: identity.full_name,
        gender: identity.gender,
        approved_eligibility: eligibility,
        department: identity.department,
        year_of_study: identity.year_of_study,
        initial_hostel_code: identity.initial_hostel_code,
        initial_room: identity.initial_room,
        initial_bed: identity.initial_bed,
        authorization_status: 'ACTIVE',
        authorized_by: req.userDoc._id,
      },
    },
    { upsert: true }
  );

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_AUTHORIZED,
    targetType: 'AuthorizedIdentity',
    targetId: identity._id,
    description: `Super Admin authorized student ${regNo}`,
    req,
  });

  return res.status(201).json(serializeIdentity(identity));
});

const addWardenIdentity = asyncHandler(async (req, res) => {
  const data = { ...req.body };
  if (data.name !== undefined && data.full_name === undefined) {
    data.full_name = data.name;
  }
  const wardenId = data.warden_id.toUpperCase();
  const email = data.email.toLowerCase();

  const existing = await AuthorizedIdentity.findOne({
    $or: [{ institution_id: wardenId }, { trusted_email: email }],
  });
  if (existing) {
    throw new ApiError(400, `Warden ID ${wardenId} or email ${email} already exists.`);
  }

  const rawHostelInputs = data.assigned_hostel_ids || data.assigned_hostels || [];
  const hostels = await resolveHostelsFromInputs(rawHostelInputs);

  await assertSingleWardenPerHostel({
    hostels,
    role: data.role || ROLES.WARDEN,
    excludeWardenId: wardenId,
    excludeEmail: email,
  });

  const identity = await AuthorizedIdentity.create({
    institution_id: wardenId,
    full_name: data.full_name || wardenId,
    trusted_email: email,
    role: data.role || ROLES.WARDEN,
    phone: data.phone || '',
    assigned_hostel_ids: hostels.map((h) => h.code),
    permissions: data.permissions || [],
    account_status: ACCOUNT_STATUSES.INVITED,
    created_by: req.userDoc._id,
  });

  await AuthorizedWarden.updateOne(
    { warden_id: wardenId },
    {
      $setOnInsert: {
        warden_id: wardenId,
        email,
        full_name: identity.full_name,
        role: identity.role,
        assigned_hostels: hostels.map((h) => h._id),
        authorization_status: 'ACTIVE',
        authorized_by: req.userDoc._id,
      },
    },
    { upsert: true }
  );

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_AUTHORIZED,
    targetType: 'AuthorizedIdentity',
    targetId: identity._id,
    description: `Super Admin authorized ${identity.role} ${wardenId}`,
    req,
  });

  return res.status(201).json(serializeIdentity(identity));
});

const addAdminIdentity = asyncHandler(async (req, res) => {
  const data = { ...req.body };
  if (data.name !== undefined && data.full_name === undefined) {
    data.full_name = data.name;
  }
  const staffId = data.staff_id.toUpperCase();
  const email = data.email.toLowerCase();

  const existing = await AuthorizedIdentity.findOne({
    $or: [{ institution_id: staffId }, { trusted_email: email }],
  });
  if (existing) {
    throw new ApiError(400, `Staff ID ${staffId} or email ${email} already exists.`);
  }

  const identity = await AuthorizedIdentity.create({
    institution_id: staffId,
    full_name: data.full_name,
    trusted_email: email,
    role: data.role || ROLES.HOSTEL_ADMIN,
    permissions: data.permissions || [],
    account_status: ACCOUNT_STATUSES.INVITED,
    created_by: req.userDoc._id,
  });

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_AUTHORIZED,
    targetType: 'AuthorizedIdentity',
    targetId: identity._id,
    description: `Super Admin authorized ${identity.role} ${staffId}`,
    req,
  });

  return res.status(201).json(serializeIdentity(identity));
});

const updateIdentity = asyncHandler(async (req, res) => {
  const identity = await AuthorizedIdentity.findById(req.params.id);
  if (!identity) {
    throw new ApiError(404, 'Authorized identity not found.');
  }

  const data = { ...req.body };
  if (data.name !== undefined && data.full_name === undefined) {
    data.full_name = data.name;
  }

  if (identity.role === ROLES.STUDENT && (data.initial_hostel_code !== undefined || data.initial_room !== undefined || data.initial_bed !== undefined)) {
    const nextH = data.initial_hostel_code ?? identity.initial_hostel_code;
    const nextR = data.initial_room ?? identity.initial_room;
    const nextB = data.initial_bed ?? identity.initial_bed;
    if (nextH && nextR) {
      await assertBedAvailableForStudent({
        hostelCode: nextH,
        roomNumber: nextR,
        bedNumber: nextB || 'A',
        excludeStudentId: identity.user,
        excludeRegNo: identity.institution_id,
      });
    }
  }

  let resolvedWardenHostels = null;
  if ([ROLES.WARDEN, ROLES.CHIEF_WARDEN].includes(identity.role) && data.assigned_hostel_ids !== undefined) {
    resolvedWardenHostels = await resolveHostelsFromInputs(data.assigned_hostel_ids);
    await assertSingleWardenPerHostel({
      hostels: resolvedWardenHostels,
      role: data.role || identity.role,
      excludeWardenId: identity.institution_id,
      excludeEmail: identity.trusted_email,
    });
    identity.assigned_hostel_ids = resolvedWardenHostels.map((h) => h.code);
  }

  for (const field of [
    'full_name',
    'trusted_email',
    'gender',
    'eligibility_classification',
    'department',
    'year_of_study',
    'initial_hostel_code',
    'initial_room',
    'initial_bed',
    'permissions',
    'phone',
  ]) {
    if (data[field] !== undefined) {
      identity[field] = data[field];
    }
  }
  await identity.save();

  // Synchronize downstream User / Profile / Legacy rosters cleanly
  if (identity.role === ROLES.STUDENT) {
    await AuthorizedStudent.updateOne(
      { registration_number: identity.institution_id },
      {
        $set: {
          full_name: identity.full_name,
          email: identity.trusted_email,
          gender: identity.gender || GENDERS.MALE,
          approved_eligibility: identity.eligibility_classification || HOSTEL_CATEGORIES.BOYS,
          department: identity.department,
          year_of_study: identity.year_of_study,
          initial_hostel_code: identity.initial_hostel_code,
          initial_room: identity.initial_room,
          initial_bed: identity.initial_bed,
        },
      }
    );

    if (identity.user) {
      const user = await User.findById(identity.user);
      if (user) {
        if (identity.initial_hostel_code && identity.initial_room) {
          await syncStudentInitialAllocation({
            user,
            hostelCode: identity.initial_hostel_code,
            roomNumber: identity.initial_room,
            bedNumber: identity.initial_bed || 'A',
            category: resolveCategoryFromEligibility(identity.eligibility_classification, identity.gender),
          });
        }
        await StudentProfile.updateOne(
          { user: user._id },
          {
            $set: {
              department: identity.department,
              year_of_study: identity.year_of_study,
              hostel_category: resolveCategoryFromEligibility(identity.eligibility_classification, identity.gender),
            },
          }
        );
      }
    }
  } else if ([ROLES.WARDEN, ROLES.CHIEF_WARDEN].includes(identity.role)) {
    const hostelIds = resolvedWardenHostels
      ? resolvedWardenHostels.map((h) => h._id)
      : (await resolveHostelsFromInputs(identity.assigned_hostel_ids)).map((h) => h._id);

    await AuthorizedWarden.updateOne(
      { warden_id: identity.institution_id },
      {
        $set: {
          full_name: identity.full_name,
          email: identity.trusted_email,
          assigned_hostels: hostelIds,
        },
      }
    );
    if (identity.user) {
      await WardenProfile.updateOne(
        { user: identity.user },
        { $set: { assigned_hostels: hostelIds } }
      );
    }
  }

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_UPDATED,
    targetType: 'AuthorizedIdentity',
    targetId: identity._id,
    description: `Updated authorized identity ${identity.institution_id}`,
    req,
  });

  return res.status(200).json(serializeIdentity(identity));
});

const deleteIdentity = asyncHandler(async (req, res) => {
  const identity = await AuthorizedIdentity.findById(req.params.id);
  if (!identity) {
    throw new ApiError(404, 'Authorized identity not found.');
  }

  if (identity.user) {
    await RoomAllocation.updateMany(
      { student: identity.user, is_active: true },
      { $set: { is_active: false, released_at: new Date() } }
    );
    await StudentProfile.deleteOne({ user: identity.user });
    await WardenProfile.deleteOne({ user: identity.user });
    await User.deleteOne({ _id: identity.user });
  }
  await AuthorizedStudent.deleteOne({ registration_number: identity.institution_id });
  await AuthorizedWarden.deleteOne({ warden_id: identity.institution_id });
  await AuthorizedIdentity.deleteOne({ _id: identity._id });

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_DELETED,
    targetType: 'AuthorizedIdentity',
    targetId: identity.institution_id,
    description: `Super Admin permanently deleted identity ${identity.institution_id}`,
    req,
  });

  return res.status(204).send();
});

const deallocateIdentityRoom = asyncHandler(async (req, res) => {
  const identity = await AuthorizedIdentity.findById(req.params.id);
  if (!identity) {
    throw new ApiError(404, 'Authorized identity not found.');
  }
  const linkedUser = identity.user ? await User.findById(identity.user) : null;
  const authStudent = await AuthorizedStudent.findOne({ registration_number: identity.institution_id });

  await deallocateStudentRoom({
    studentUser: linkedUser,
    authStudent,
    authIdentity: identity,
    actor: req.userDoc,
    reason: req.body?.reason || 'Deallocated by Super Admin',
    req,
  });

  return res.status(200).json({ detail: `Room deallocated for ${identity.institution_id}.` });
});

const unassignIdentityHostel = asyncHandler(async (req, res) => {
  const identity = await AuthorizedIdentity.findById(req.params.id);
  if (!identity) {
    throw new ApiError(404, 'Authorized identity not found.');
  }
  const targetVal = req.body?.hostel_code || req.body?.hostel_id;
  const targets = await resolveHostelsFromInputs([targetVal]);
  const removeCodes = new Set([
    String(targetVal || '').toUpperCase(),
    ...targets.map((h) => h.code),
    ...targets.map((h) => String(h._id)),
  ]);

  identity.assigned_hostel_ids = (identity.assigned_hostel_ids || []).filter(
    (item) => !removeCodes.has(String(item).toUpperCase())
  );
  await identity.save();

  const remaining = await resolveHostelsFromInputs(identity.assigned_hostel_ids);
  const remainingIds = remaining.map((h) => h._id);
  await AuthorizedWarden.updateOne(
    { warden_id: identity.institution_id },
    { $set: { assigned_hostels: remainingIds } }
  );
  if (identity.user) {
    await WardenProfile.updateOne(
      { user: identity.user },
      { $set: { assigned_hostels: remainingIds } }
    );
  }

  return res.status(200).json({
    detail: `Hostel unassigned from ${identity.institution_id}.`,
    identity: identity.toJSON(),
  });
});

const resendInvitation = asyncHandler(async (req, res) => {
  const identity = await AuthorizedIdentity.findById(req.params.id);
  if (!identity) {
    throw new ApiError(404, 'Authorized identity not found.');
  }
  if (identity.account_status === ACCOUNT_STATUSES.ACTIVE) {
    throw new ApiError(400, 'Account is already active.');
  }
  if ([ACCOUNT_STATUSES.SUSPENDED, ACCOUNT_STATUSES.REVOKED].includes(identity.account_status)) {
    throw new ApiError(403, `Cannot invite ${identity.account_status} identity.`);
  }

  const { expires_in_seconds } = await issueOtpChallenge({
    purpose: OTP_PURPOSES.ACCOUNT_ACTIVATION,
    identifier: identity.institution_id,
    email: identity.trusted_email,
    fullName: identity.full_name,
    purposeLabel: 'Account Activation Invitation',
    enforceCooldown: false,
  });

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.IDENTITY_INVITATION_RESENT,
    targetType: 'AuthorizedIdentity',
    targetId: identity._id,
    description: `Activation OTP re-sent for ${identity.institution_id} (${identity.trusted_email})`,
    req,
  });

  // SEC-02 fix: never return raw OTP in API responses
  return res.status(200).json({
    detail: `Fresh activation OTP sent to ${identity.trusted_email}.`,
    expires_in_seconds,
  });
});

const importIdentitiesCsv = asyncHandler(async (req, res) => {
  const csvText = req.file ? req.file.buffer.toString('utf8') : req.body?.csv_text || '';
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    throw new ApiError(400, 'CSV file is empty or invalid.');
  }

  let created_count = 0;
  let updated_count = 0;
  let skipped_count = 0;
  const errors = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const regNo = String(row.registration_number || row.institution_id || '').trim().toUpperCase();
    const email = String(row.email || row.trusted_email || '').trim().toLowerCase();
    const name = row.name || row.full_name || regNo;
    if (!regNo || !email || !email.includes('@')) {
      skipped_count += 1;
      errors.push(`Row ${i + 2}: missing valid registration_number or email.`);
      continue;
    }

    const gender = String(row.gender || 'MALE').trim().toUpperCase();
    const eligibility = String(row.eligibility || row.approved_eligibility || (gender === 'FEMALE' ? 'GIRLS' : 'BOYS')).trim().toUpperCase();

    const existing = await AuthorizedIdentity.findOne({ institution_id: regNo });
    if (existing) {
      existing.full_name = name;
      existing.trusted_email = email;
      existing.department = row.department || existing.department;
      existing.year_of_study = Number(row.year || row.year_of_study) || existing.year_of_study;
      await existing.save();
      updated_count += 1;
    } else {
      await AuthorizedIdentity.create({
        institution_id: regNo,
        full_name: name,
        trusted_email: email,
        role: ROLES.STUDENT,
        gender: ['MALE', 'FEMALE', 'OTHER'].includes(gender) ? gender : 'MALE',
        eligibility_classification: ['BOYS', 'GIRLS'].includes(eligibility) ? eligibility : 'BOYS',
        department: row.department || '',
        year_of_study: Number(row.year || row.year_of_study) || 1,
        account_status: ACCOUNT_STATUSES.INVITED,
        created_by: req.userDoc._id,
      });
      await AuthorizedStudent.updateOne(
        { registration_number: regNo },
        {
          $setOnInsert: {
            registration_number: regNo,
            email,
            full_name: name,
            gender: ['MALE', 'FEMALE', 'OTHER'].includes(gender) ? gender : 'MALE',
            approved_eligibility: ['BOYS', 'GIRLS'].includes(eligibility) ? eligibility : 'BOYS',
            department: row.department || '',
            year_of_study: Number(row.year || row.year_of_study) || 1,
            authorized_by: req.userDoc._id,
          },
        },
        { upsert: true }
      );
      created_count += 1;
    }
  }

  return res.status(200).json({ created_count, updated_count, skipped_count, errors });
});

async function transitionIdentityAccountStatus(req, res, targetStatus, auditAction) {
  const targetId = req.params.id;
  let identity = await AuthorizedIdentity.findById(targetId).catch(() => null);
  if (!identity) {
    identity = await AuthorizedIdentity.findOne({ user: targetId }).catch(() => null);
  }
  const user = identity?.user
    ? await User.findById(identity.user)
    : await User.findById(targetId).catch(() => null);

  if (!identity && !user) {
    throw new ApiError(404, 'Account or authorized identity not found.');
  }

  if (user) {
    user.account_status = targetStatus;
    if (targetStatus === ACCOUNT_STATUSES.REVOKED) {
      user.is_active = false;
    } else if (targetStatus === ACCOUNT_STATUSES.ACTIVE) {
      user.is_active = true;
    }
    if (targetStatus === ACCOUNT_STATUSES.SUSPENDED || targetStatus === ACCOUNT_STATUSES.REVOKED) {
      user.session_version = (user.session_version || 1) + 1;
    }
    await user.save();
  }

  if (identity) {
    identity.account_status = targetStatus;
    await identity.save();
    await AuthorizedStudent.updateOne(
      { registration_number: identity.institution_id },
      { $set: { authorization_status: targetStatus } }
    );
    await AuthorizedWarden.updateOne(
      { warden_id: identity.institution_id },
      { $set: { authorization_status: targetStatus } }
    );
  }

  await logAudit({
    actor: req.userDoc,
    action: auditAction,
    targetType: 'User',
    targetId: user?._id || identity?._id,
    description: `Account status changed to ${targetStatus} for ${identity?.institution_id || user?.email}`,
    req,
  });

  return res.status(200).json({
    detail: `Account ${targetStatus.toLowerCase()} successfully.`,
    account_status: targetStatus,
  });
}

const suspendAccount = asyncHandler((req, res) =>
  transitionIdentityAccountStatus(req, res, ACCOUNT_STATUSES.SUSPENDED, AUDIT_ACTIONS.ACCOUNT_SUSPENDED)
);

const reactivateAccount = asyncHandler((req, res) =>
  transitionIdentityAccountStatus(req, res, ACCOUNT_STATUSES.ACTIVE, AUDIT_ACTIONS.ACCOUNT_REACTIVATED)
);

const revokeAccount = asyncHandler((req, res) =>
  transitionIdentityAccountStatus(req, res, ACCOUNT_STATUSES.REVOKED, AUDIT_ACTIONS.ACCOUNT_REVOKED)
);

const getSuperAdminAuditLogs = asyncHandler(async (req, res) => {
  const { action, search } = req.query;
  const query = {};
  if (action && action !== 'ALL') query.action = action;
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

  const logs = await AuditEntry.find(query).sort({ created_at: -1 }).limit(300);
  if (req.query.page !== undefined || req.query.page_size !== undefined) {
    return res.status(200).json(paginateArray(logs.map((l) => l.toJSON()), req));
  }
  const limit = Math.min(300, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
  return res.status(200).json(logs.slice(0, limit).map((l) => l.toJSON()));
});

const getSuperAdminMetrics = asyncHandler(async (_req, res) => {
  const [
    totalIdentities,
    activeCount,
    invitedCount,
    pendingVerificationCount,
    suspendedCount,
    revokedCount,
    studentCount,
    wardenCount,
    chiefWardenCount,
    adminCount,
    superAdminCount,
    deanCount,
    auditCount,
    activeProposalsCount,
  ] = await Promise.all([
    AuthorizedIdentity.countDocuments(),
    AuthorizedIdentity.countDocuments({ account_status: ACCOUNT_STATUSES.ACTIVE }),
    AuthorizedIdentity.countDocuments({ account_status: ACCOUNT_STATUSES.INVITED }),
    AuthorizedIdentity.countDocuments({ account_status: ACCOUNT_STATUSES.PENDING_VERIFICATION }),
    AuthorizedIdentity.countDocuments({ account_status: ACCOUNT_STATUSES.SUSPENDED }),
    AuthorizedIdentity.countDocuments({ account_status: ACCOUNT_STATUSES.REVOKED }),
    AuthorizedIdentity.countDocuments({ role: ROLES.STUDENT }),
    AuthorizedIdentity.countDocuments({ role: ROLES.WARDEN }),
    AuthorizedIdentity.countDocuments({ role: ROLES.CHIEF_WARDEN }),
    AuthorizedIdentity.countDocuments({ role: ROLES.HOSTEL_ADMIN }),
    AuthorizedIdentity.countDocuments({ role: ROLES.SUPER_ADMIN }),
    AuthorizedIdentity.countDocuments({ role: ROLES.DEAN }),
    AuditEntry.countDocuments(),
    ExchangeProposal.countDocuments({ status: { $in: ['PENDING_ACCEPTANCE', 'PENDING_APPROVAL'] } }),
  ]);

  const activationRate =
    totalIdentities > 0 ? Math.round((activeCount / totalIdentities) * 1000) / 10 : 0;

  return res.status(200).json({
    // Exact Django response shape consumed by SuperAdminDashboard.jsx
    total_authorized: totalIdentities,
    by_role: {
      students: studentCount,
      wardens: wardenCount + chiefWardenCount,
      admins: adminCount + superAdminCount + deanCount,
    },
    by_status: {
      active: activeCount,
      pending_activation: pendingVerificationCount,
      invited: invitedCount,
      suspended: suspendedCount,
      revoked: revokedCount,
    },
    activation_rate: activationRate,
    // Detailed MERN summary fields
    total_identities: totalIdentities,
    active_accounts: activeCount,
    invited_accounts: invitedCount,
    pending_verification: pendingVerificationCount,
    suspended_accounts: suspendedCount,
    revoked_accounts: revokedCount,
    pending_activation: invitedCount + pendingVerificationCount,
    audit_events_count: auditCount,
    active_proposals_count: activeProposalsCount,
    role_breakdown: {
      STUDENT: studentCount,
      WARDEN: wardenCount,
      CHIEF_WARDEN: chiefWardenCount,
      HOSTEL_ADMIN: adminCount,
      SUPER_ADMIN: superAdminCount,
      DEAN: deanCount,
    },
  });
});

module.exports = {
  listIdentities,
  getIdentity,
  addStudentIdentity,
  addWardenIdentity,
  addAdminIdentity,
  updateIdentity,
  deleteIdentity,
  deallocateIdentityRoom,
  unassignIdentityHostel,
  resendInvitation,
  importIdentitiesCsv,
  suspendAccount,
  reactivateAccount,
  revokeAccount,
  getSuperAdminAuditLogs,
  getSuperAdminMetrics,
};
