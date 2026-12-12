const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const mongoose = require('mongoose');
require('../config/env');
const { connectDatabase, disconnectDatabase } = require('../config/db');
const models = require('../models');
const { ensureDefaultPolicies } = require('../services/policy.service');
const { ROLES, ROLE_VALUES } = require('../constants/roles');
const {
  ACCOUNT_STATUSES,
  AUTHORIZATION_STATUSES,
  GENDERS,
  HOSTEL_CATEGORIES,
  BLOCK_GENDER_RESTRICTIONS,
  ROOM_TYPES,
  REQUEST_STATUSES,
  PROPOSAL_STATUSES,
  APPROVAL_DECISIONS,
  TRANSFER_TYPES,
} = require('../constants/statuses');

const {
  User,
  StudentProfile,
  WardenProfile,
  AuthorizedIdentity,
  AuthorizedStudent,
  AuthorizedWarden,
  Hostel,
  HostelBlock,
  Room,
  Bed,
  RoomAllocation,
  ExchangeRequest,
  ExchangeProposal,
  Approval,
  TransferRecord,
  PolicyRule,
  Notification,
  AuditEntry,
  OtpChallenge,
} = models;

const EXPORT_SQL = `
SELECT json_build_object(
  'users', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM users t), '[]'::json),
  'hostels', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM hostels t), '[]'::json),
  'blocks', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM blocks t), '[]'::json),
  'rooms', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM rooms t), '[]'::json),
  'beds', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM beds t), '[]'::json),
  'policy_rules', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM policy_rules t), '[]'::json),
  'authorized_identities', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM authorized_identities t), '[]'::json),
  'authorized_students', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM authorized_students t), '[]'::json),
  'authorized_wardens', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM authorized_wardens t), '[]'::json),
  'authorized_wardens_assigned_hostels', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM authorized_wardens_assigned_hostels t), '[]'::json),
  'student_profiles', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM student_profiles t), '[]'::json),
  'warden_assignments', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM warden_assignments t), '[]'::json),
  'allocations', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM allocations t), '[]'::json),
  'exchange_requests', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM exchange_requests t), '[]'::json),
  'exchange_proposals', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM exchange_proposals t), '[]'::json),
  'proposal_participants', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM proposal_participants t), '[]'::json),
  'approvals', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM approvals t), '[]'::json),
  'transfer_records', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM transfer_records t), '[]'::json),
  'notifications', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM notifications t), '[]'::json),
  'audit_entries', COALESCE((SELECT json_agg(t ORDER BY t.id) FROM audit_entries t), '[]'::json)
)::text;
`.trim();

function resolvePsqlBinary() {
  if (process.env.PG_PSQL_BIN && fs.existsSync(process.env.PG_PSQL_BIN)) {
    return process.env.PG_PSQL_BIN;
  }
  const winDefault16 = 'C:\\Program Files\\PostgreSQL\\16\\bin\\psql.exe';
  const winDefault18 = 'C:\\Program Files\\PostgreSQL\\18\\bin\\psql.exe';
  if (process.platform === 'win32') {
    if (fs.existsSync(winDefault16)) return winDefault16;
    if (fs.existsSync(winDefault18)) return winDefault18;
  }
  return 'psql';
}

function loadSourceDump(inputPath) {
  if (inputPath) {
    const abs = path.resolve(process.cwd(), inputPath);
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  }

  const psqlBin = resolvePsqlBinary();
  const host = process.env.PGHOST || '127.0.0.1';
  const port = String(process.env.PGPORT || '5433');
  const database = process.env.PGDATABASE || 'hostel_exchange';
  const user = process.env.PGUSER || 'postgres';

  if (!process.env.PGPASSWORD) {
    throw new Error('PGPASSWORD environment variable (or --input=<json>) is required to extract PostgreSQL records.');
  }

  const raw = execFileSync(
    psqlBin,
    ['-h', host, '-p', port, '-U', user, '-d', database, '-X', '-A', '-t', '-q', '-c', EXPORT_SQL],
    {
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
      env: { ...process.env },
    }
  );
  return JSON.parse(raw.trim());
}

function mapRole(rawRole) {
  const clean = String(rawRole || ROLES.STUDENT).toUpperCase();
  return ROLE_VALUES.includes(clean) ? clean : ROLES.STUDENT;
}

function mapAccountStatus(authStatus, activationStatus, hasUserAccount) {
  const auth = String(authStatus || 'ACTIVE').toUpperCase();
  if (auth === AUTHORIZATION_STATUSES.SUSPENDED) return ACCOUNT_STATUSES.SUSPENDED;
  if (auth === AUTHORIZATION_STATUSES.REVOKED) return ACCOUNT_STATUSES.REVOKED;

  const act = String(activationStatus || '').toUpperCase();
  if (!hasUserAccount) {
    return act === 'PENDING_VERIFICATION'
      ? ACCOUNT_STATUSES.PENDING_VERIFICATION
      : ACCOUNT_STATUSES.INVITED;
  }
  if (act === 'PENDING_ACTIVATION' || act === 'INVITED') return ACCOUNT_STATUSES.INVITED;
  if (act === 'PENDING_VERIFICATION') return ACCOUNT_STATUSES.PENDING_VERIFICATION;
  return ACCOUNT_STATUSES.ACTIVE;
}

function mapPolicyValueType(rawType) {
  const upper = String(rawType || 'STR').toUpperCase();
  if (upper === 'INTEGER' || upper === 'INT') return 'INT';
  if (upper === 'BOOLEAN' || upper === 'BOOL') return 'BOOL';
  return 'STR';
}

function mapProposalStatus(rawStatus) {
  const upper = String(rawStatus || 'PENDING_ACCEPTANCE').toUpperCase();
  if (upper === 'COMPLETED') return PROPOSAL_STATUSES.APPROVED;
  return Object.values(PROPOSAL_STATUSES).includes(upper) ? upper : PROPOSAL_STATUSES.PENDING_ACCEPTANCE;
}

function parseJsonArray(val) {
  if (Array.isArray(val)) return val;
  if (!val) return [];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function clearTargetCollections() {
  await Promise.all([
    RoomAllocation.deleteMany({}),
    Approval.deleteMany({}),
    TransferRecord.deleteMany({}),
    ExchangeProposal.deleteMany({}),
    ExchangeRequest.deleteMany({}),
    Notification.deleteMany({}),
    AuditEntry.deleteMany({}),
    OtpChallenge.deleteMany({}),
    StudentProfile.deleteMany({}),
    WardenProfile.deleteMany({}),
    AuthorizedStudent.deleteMany({}),
    AuthorizedWarden.deleteMany({}),
    AuthorizedIdentity.deleteMany({}),
    Bed.deleteMany({}),
    Room.deleteMany({}),
    HostelBlock.deleteMany({}),
    Hostel.deleteMany({}),
    PolicyRule.deleteMany({}),
    User.deleteMany({}),
  ]);
}

async function migratePostgresToMongo({ inputPath = null, clean = false } = {}) {
  const dump = loadSourceDump(inputPath);
  const managedConnection = mongoose.connection.readyState !== 1;
  if (managedConnection) {
    await connectDatabase();
  }

  if (clean) {
    await clearTargetCollections();
  }

  const hostelMap = new Map();
  const blockMap = new Map();
  const roomMap = new Map();
  const bedMap = new Map();
  const userMap = new Map();
  const requestMap = new Map();
  const proposalMap = new Map();

  // Compute max floor per hostel from source blocks/rooms
  const blockToHostel = new Map((dump.blocks || []).map((b) => [b.id, b.hostel_id]));
  const maxFloorByHostel = new Map();
  for (const r of dump.rooms || []) {
    const hId = blockToHostel.get(r.block_id);
    if (hId) {
      maxFloorByHostel.set(hId, Math.max(maxFloorByHostel.get(hId) || 1, Number(r.floor || 1)));
    }
  }

  // 1. Hostels
  for (const h of dump.hostels || []) {
    const code = String(h.code || h.name).trim().toUpperCase();
    const cat = Object.values(HOSTEL_CATEGORIES).includes(String(h.hostel_category || '').toUpperCase())
      ? String(h.hostel_category).toUpperCase()
      : HOSTEL_CATEGORIES.BOYS;
    const doc = await Hostel.findOneAndUpdate(
      { code },
      {
        $set: {
          name: String(h.name || code).trim(),
          code,
          hostel_category: cat,
          total_floors: Math.max(1, maxFloorByHostel.get(h.id) || Number(h.total_blocks || 4)),
          description: h.address || `${h.name} institutional residence`,
          is_active: h.is_active !== false,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
    hostelMap.set(String(h.id), doc);
  }

  // 2. Blocks
  for (const b of dump.blocks || []) {
    const hDoc = hostelMap.get(String(b.hostel_id));
    if (!hDoc) continue;
    const genderRestr = Object.values(BLOCK_GENDER_RESTRICTIONS).includes(String(b.gender_restriction || '').toUpperCase())
      ? String(b.gender_restriction).toUpperCase()
      : hDoc.hostel_category;
    const doc = await HostelBlock.findOneAndUpdate(
      { hostel: hDoc._id, name: String(b.name).trim() },
      {
        $set: {
          hostel: hDoc._id,
          name: String(b.name).trim(),
          floor_count: Math.max(1, Number(b.floor_count || 4)),
          gender_restriction: genderRestr,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
    blockMap.set(String(b.id), doc);
  }

  // 3. Rooms
  for (const r of dump.rooms || []) {
    const blkDoc = blockMap.get(String(r.block_id));
    if (!blkDoc) continue;
    const rType = Object.values(ROOM_TYPES).includes(String(r.room_type || '').toUpperCase())
      ? String(r.room_type).toUpperCase()
      : ROOM_TYPES.DOUBLE;
    const doc = await Room.findOneAndUpdate(
      { block: blkDoc._id, room_number: String(r.room_number).trim() },
      {
        $set: {
          block: blkDoc._id,
          hostel: blkDoc.hostel,
          room_number: String(r.room_number).trim(),
          floor: Math.max(0, Number(r.floor ?? 1)),
          room_type: rType,
          capacity: Math.max(1, Number(r.capacity || 2)),
          is_active: r.is_active !== false,
          is_available_for_exchange: r.is_available_for_exchange !== false,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
    roomMap.set(String(r.id), doc);
  }

  // 4. Beds
  for (const bed of dump.beds || []) {
    const roomDoc = roomMap.get(String(bed.room_id));
    if (!roomDoc) continue;
    const doc = await Bed.findOneAndUpdate(
      { room: roomDoc._id, bed_number: String(bed.bed_number).trim().toUpperCase() },
      {
        $set: {
          room: roomDoc._id,
          bed_number: String(bed.bed_number).trim().toUpperCase(),
          is_active: bed.is_active !== false,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
    bedMap.set(String(bed.id), doc);
  }

  // 5. Users (preserving pbkdf2_sha256$ hashes cleanly via direct collection or User.save)
  const usersByEmail = new Map();
  const usersByReg = new Map();
  for (const u of dump.users || []) {
    const email = String(u.email || '').trim().toLowerCase();
    const regNo = u.registration_number ? String(u.registration_number).trim().toUpperCase() : null;
    const wardenId = u.warden_id ? String(u.warden_id).trim().toUpperCase() : null;
    const username = (regNo || wardenId || email).trim();
    const role = mapRole(u.role);
    const rawAcc = String(u.account_status || 'ACTIVE').toUpperCase();
    const accountStatus = Object.values(ACCOUNT_STATUSES).includes(rawAcc)
      ? rawAcc
      : ACCOUNT_STATUSES.ACTIVE;

    let doc = await User.findOne({ email }).select('+password');
    if (!doc) {
      doc = new User({
        username,
        email,
        password: u.password,
        first_name: u.first_name || '',
        last_name: u.last_name || '',
        role,
        phone: u.phone || '',
        registration_number: regNo,
        account_status: accountStatus,
        is_verified_student: Boolean(u.is_email_verified && role === ROLES.STUDENT),
        is_active: u.is_active !== false,
        is_staff: Boolean(u.is_staff || [ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN].includes(role)),
        session_version: Math.max(1, Number(u.session_version || 1)),
        last_login: u.last_login_at ? new Date(u.last_login_at) : u.last_login ? new Date(u.last_login) : null,
      });
    } else {
      doc.password = u.password;
      doc.first_name = u.first_name || doc.first_name;
      doc.last_name = u.last_name || doc.last_name;
      doc.role = role;
      doc.account_status = accountStatus;
      doc.is_active = u.is_active !== false;
      doc.is_staff = Boolean(u.is_staff || [ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN].includes(role));
    }
    await doc.save();
    userMap.set(String(u.id), doc);
    usersByEmail.set(email, doc);
    if (regNo) usersByReg.set(regNo, doc);
  }

  // 6. Policies
  for (const p of dump.policy_rules || []) {
    const updater = p.updated_by_id ? userMap.get(String(p.updated_by_id))?._id || null : null;
    await PolicyRule.findOneAndUpdate(
      { key: String(p.key).trim().toUpperCase() },
      {
        $set: {
          key: String(p.key).trim().toUpperCase(),
          value: String(p.value),
          value_type: mapPolicyValueType(p.value_type),
          description: p.description || '',
          is_active: p.is_active !== false,
          updated_by: updater,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
  }
  await ensureDefaultPolicies();

  // 7. Authorized Identities
  for (const ai of dump.authorized_identities || []) {
    const instId = String(ai.institution_id).trim().toUpperCase();
    const email = String(ai.trusted_email || '').trim().toLowerCase();
    const matchedUser = usersByEmail.get(email) || usersByReg.get(instId) || null;
    const role = mapRole(ai.role);
    const gender = Object.values(GENDERS).includes(String(ai.gender || '').toUpperCase())
      ? String(ai.gender).toUpperCase()
      : '';
    const elig = Object.values(HOSTEL_CATEGORIES).includes(String(ai.eligibility_classification || '').toUpperCase())
      ? String(ai.eligibility_classification).toUpperCase()
      : '';
    const mappedHostelIds = parseJsonArray(ai.assigned_hostel_ids).map((rawId) => {
      const hDoc = hostelMap.get(String(rawId));
      return hDoc ? String(hDoc._id) : String(rawId);
    });

    await AuthorizedIdentity.findOneAndUpdate(
      { institution_id: instId },
      {
        $set: {
          institution_id: instId,
          full_name: ai.name || ai.full_name || instId,
          trusted_email: email,
          role,
          gender,
          eligibility_classification: elig,
          department: ai.department || '',
          year_of_study: Math.min(6, Math.max(1, Number(ai.year_of_study || 1))),
          initial_hostel_code: String(ai.initial_hostel_code || '').trim().toUpperCase(),
          initial_room: String(ai.initial_room || '').trim(),
          initial_bed: String(ai.initial_bed || '').trim().toUpperCase(),
          assigned_hostel_ids: mappedHostelIds,
          permissions: parseJsonArray(ai.permissions).map(String),
          account_status: mapAccountStatus(ai.authorization_status, ai.activation_status, Boolean(matchedUser)),
          user: matchedUser?._id || null,
          created_by: ai.created_by_id ? userMap.get(String(ai.created_by_id))?._id || null : null,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
  }

  // 8. Authorized Students
  for (const as of dump.authorized_students || []) {
    const regNo = String(as.registration_number).trim().toUpperCase();
    const email = String(as.email || '').trim().toLowerCase();
    const matchedUser = usersByEmail.get(email) || usersByReg.get(regNo) || null;
    await AuthorizedStudent.findOneAndUpdate(
      { registration_number: regNo },
      {
        $set: {
          registration_number: regNo,
          email,
          full_name: as.full_name || regNo,
          gender: Object.values(GENDERS).includes(String(as.gender || '').toUpperCase())
            ? String(as.gender).toUpperCase()
            : GENDERS.MALE,
          approved_eligibility: Object.values(HOSTEL_CATEGORIES).includes(String(as.approved_eligibility || '').toUpperCase())
            ? String(as.approved_eligibility).toUpperCase()
            : HOSTEL_CATEGORIES.BOYS,
          department: as.department || '',
          year_of_study: Math.min(6, Math.max(1, Number(as.year_of_study || 1))),
          initial_hostel_code: String(as.initial_hostel_code || '').trim().toUpperCase(),
          initial_room: String(as.initial_room || '').trim(),
          initial_bed: String(as.initial_bed || '').trim().toUpperCase(),
          authorization_status: Object.values(AUTHORIZATION_STATUSES).includes(String(as.authorization_status || '').toUpperCase())
            ? String(as.authorization_status).toUpperCase()
            : AUTHORIZATION_STATUSES.ACTIVE,
          is_registered: Boolean(matchedUser || as.is_registered),
          registered_user: matchedUser?._id || null,
          authorized_by: as.created_by_id ? userMap.get(String(as.created_by_id))?._id || null : null,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
  }

  // 9. Authorized Wardens & hostel links
  const wardenHostelsByPgId = new Map();
  for (const link of dump.authorized_wardens_assigned_hostels || []) {
    const wKey = String(link.authorizedwarden_id || link.authorized_warden_id || '');
    const hDoc = hostelMap.get(String(link.hostel_id));
    if (wKey && hDoc) {
      if (!wardenHostelsByPgId.has(wKey)) wardenHostelsByPgId.set(wKey, []);
      wardenHostelsByPgId.get(wKey).push(hDoc._id);
    }
  }
  for (const aw of dump.authorized_wardens || []) {
    const wid = String(aw.warden_id).trim().toUpperCase();
    const email = String(aw.email || '').trim().toLowerCase();
    const matchedUser = usersByEmail.get(email) || null;
    const role = String(aw.role || '').toUpperCase() === ROLES.CHIEF_WARDEN ? ROLES.CHIEF_WARDEN : ROLES.WARDEN;
    await AuthorizedWarden.findOneAndUpdate(
      { warden_id: wid },
      {
        $set: {
          warden_id: wid,
          email,
          full_name: aw.full_name || wid,
          role,
          phone: aw.phone || '',
          assigned_hostels: wardenHostelsByPgId.get(String(aw.id)) || [],
          authorization_status: Object.values(AUTHORIZATION_STATUSES).includes(String(aw.authorization_status || '').toUpperCase())
            ? String(aw.authorization_status).toUpperCase()
            : AUTHORIZATION_STATUSES.ACTIVE,
          is_registered: Boolean(matchedUser || aw.is_registered),
          registered_user: matchedUser?._id || null,
          authorized_by: aw.approved_by_id ? userMap.get(String(aw.approved_by_id))?._id || null : null,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
  }

  // 10. Student & Warden Profiles + Allocations (when source records exist)
  for (const sp of dump.student_profiles || []) {
    const uDoc = userMap.get(String(sp.user_id));
    if (!uDoc) continue;
    await StudentProfile.findOneAndUpdate(
      { user: uDoc._id },
      {
        $set: {
          user: uDoc._id,
          registration_number: String(sp.registration_number || uDoc.registration_number || uDoc.username).toUpperCase(),
          gender: Object.values(GENDERS).includes(String(sp.gender || '').toUpperCase())
            ? String(sp.gender).toUpperCase()
            : GENDERS.MALE,
          hostel_category: Object.values(HOSTEL_CATEGORIES).includes(String(sp.hostel_category || '').toUpperCase())
            ? String(sp.hostel_category).toUpperCase()
            : HOSTEL_CATEGORIES.BOYS,
          department: sp.department || '',
          year_of_study: Math.min(6, Math.max(1, Number(sp.year_of_study || 1))),
          fee_paid: sp.fee_paid !== false,
          disciplinary_hold: Boolean(sp.disciplinary_hold),
          last_transfer_date: sp.last_transfer_date ? new Date(sp.last_transfer_date) : null,
        },
      },
      { upsert: true }
    );
  }

  for (const alloc of dump.allocations || []) {
    const uDoc = userMap.get(String(alloc.student_id));
    const bDoc = bedMap.get(String(alloc.bed_id));
    if (!uDoc || !bDoc) continue;
    await RoomAllocation.create({
      student: uDoc._id,
      bed: bDoc._id,
      is_active: Boolean(alloc.is_active),
      allocated_at: alloc.allocated_at ? new Date(alloc.allocated_at) : new Date(),
      deactivated_at: alloc.deactivated_at ? new Date(alloc.deactivated_at) : null,
      notes: alloc.notes || 'Migrated from PostgreSQL',
    });
  }

  // 11. Exchange Requests, Proposals & Approvals
  for (const er of dump.exchange_requests || []) {
    const uDoc = userMap.get(String(er.student_id));
    const curBed = bedMap.get(String(er.current_bed_id));
    if (!uDoc || !curBed) continue;
    const status = Object.values(REQUEST_STATUSES).includes(String(er.status || '').toUpperCase())
      ? String(er.status).toUpperCase()
      : REQUEST_STATUSES.OPEN;
    const doc = await ExchangeRequest.create({
      student: uDoc._id,
      current_bed: curBed._id,
      desired_hostel: er.desired_hostel_id ? hostelMap.get(String(er.desired_hostel_id))?._id || null : null,
      desired_room: er.desired_room_id ? roomMap.get(String(er.desired_room_id))?._id || null : null,
      desired_bed: er.desired_bed_id ? bedMap.get(String(er.desired_bed_id))?._id || null : null,
      preferred_room_type: er.preferred_room_type || '',
      preferred_floor: er.preferred_floor ?? null,
      status,
      reason: er.reason || '',
      review_note: er.review_note || '',
      expires_at: er.expires_at ? new Date(er.expires_at) : new Date(Date.now() + 14 * 86400000),
    });
    requestMap.set(String(er.id), doc);
  }

  const participantsByProposalPgId = new Map();
  for (const pp of dump.proposal_participants || []) {
    const pKey = String(pp.proposal_id);
    if (!participantsByProposalPgId.has(pKey)) participantsByProposalPgId.set(pKey, []);
    const sDoc = userMap.get(String(pp.student_id));
    const reqDoc = requestMap.get(String(pp.exchange_request_id));
    const curBed = bedMap.get(String(pp.current_bed_id));
    const propBed = bedMap.get(String(pp.proposed_bed_id));
    if (sDoc && reqDoc && curBed && propBed) {
      participantsByProposalPgId.get(pKey).push({
        step_order: Number(pp.step_order || 0),
        student: sDoc._id,
        exchange_request: reqDoc._id,
        current_bed: curBed._id,
        proposed_bed: propBed._id,
        accepted: Boolean(pp.accepted),
        declined: Boolean(pp.declined),
        responded_at: pp.responded_at ? new Date(pp.responded_at) : null,
        comments: pp.comments || '',
      });
    }
  }

  for (const ep of dump.exchange_proposals || []) {
    const doc = await ExchangeProposal.findOneAndUpdate(
      { reference_code: ep.reference_code },
      {
        $set: {
          reference_code: ep.reference_code,
          cycle_length: Math.max(2, Number(ep.cycle_length || 2)),
          status: mapProposalStatus(ep.status),
          expires_at: ep.expires_at ? new Date(ep.expires_at) : new Date(),
          participants: participantsByProposalPgId.get(String(ep.id)) || [],
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
    proposalMap.set(String(ep.id), doc);
  }

  for (const ap of dump.approvals || []) {
    const propDoc = ap.proposal_id ? proposalMap.get(String(ap.proposal_id)) : null;
    if (!propDoc) continue;
    const decision = Object.values(APPROVAL_DECISIONS).includes(String(ap.decision || '').toUpperCase())
      ? String(ap.decision).toUpperCase()
      : APPROVAL_DECISIONS.APPROVED;
    await Approval.findOneAndUpdate(
      { proposal: propDoc._id },
      {
        $set: {
          proposal: propDoc._id,
          approver: ap.approver_id ? userMap.get(String(ap.approver_id))?._id || null : null,
          decision,
          remarks: ap.remarks || '',
          decided_at: ap.decided_at ? new Date(ap.decided_at) : new Date(),
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
  }

  // 12. Transfers, Notifications, Audit Entries
  for (const tr of dump.transfer_records || []) {
    const uDoc = userMap.get(String(tr.student_id));
    const fromBed = bedMap.get(String(tr.from_bed_id));
    const toBed = bedMap.get(String(tr.to_bed_id));
    if (!uDoc || !fromBed || !toBed) continue;
    await TransferRecord.create({
      student: uDoc._id,
      student_name: tr.student_name || `${uDoc.first_name} ${uDoc.last_name}`.trim() || uDoc.email,
      student_email: tr.student_email || uDoc.email,
      from_bed: fromBed._id,
      to_bed: toBed._id,
      proposal: tr.proposal_id ? proposalMap.get(String(tr.proposal_id))?._id || null : null,
      transfer_type: Object.values(TRANSFER_TYPES).includes(String(tr.transfer_type || '').toUpperCase())
        ? String(tr.transfer_type).toUpperCase()
        : TRANSFER_TYPES.CYCLE,
      approved_by: tr.approved_by_id ? userMap.get(String(tr.approved_by_id))?._id || null : null,
      completed_at: tr.completed_at ? new Date(tr.completed_at) : new Date(),
    });
  }

  for (const n of dump.notifications || []) {
    const uDoc = userMap.get(String(n.recipient_id));
    if (!uDoc) continue;
    await Notification.create({
      recipient: uDoc._id,
      title: n.title || 'Notification',
      message: n.message || '',
      is_read: Boolean(n.is_read),
      related_proposal: n.related_proposal_id ? proposalMap.get(String(n.related_proposal_id))?._id || null : null,
      created_at: n.created_at ? new Date(n.created_at) : new Date(),
    });
  }

  const auditDocs = (dump.audit_entries || []).map((ae) => {
    const actorDoc = ae.user_id ? userMap.get(String(ae.user_id)) : null;
    return {
      actor: actorDoc?._id || null,
      actor_email: actorDoc?.email || '',
      action: ae.action || 'SYSTEM_EVENT',
      target_type: ae.target_type || '',
      target_id: ae.target_id !== null && ae.target_id !== undefined ? String(ae.target_id) : '',
      description: ae.description || '',
      metadata: typeof ae.extra_data === 'object' && ae.extra_data !== null ? ae.extra_data : {},
      ip_address: ae.ip_address || null,
      user_agent: ae.user_agent || '',
      created_at: ae.created_at ? new Date(ae.created_at) : new Date(),
    };
  });
  if (auditDocs.length > 0) {
    await AuditEntry.insertMany(auditDocs, { ordered: false });
  }

  const counts = {
    hostels: await Hostel.countDocuments(),
    blocks: await HostelBlock.countDocuments(),
    rooms: await Room.countDocuments(),
    beds: await Bed.countDocuments(),
    users: await User.countDocuments(),
    authorizedIdentities: await AuthorizedIdentity.countDocuments(),
    authorizedStudents: await AuthorizedStudent.countDocuments(),
    authorizedWardens: await AuthorizedWarden.countDocuments(),
    policyRules: await PolicyRule.countDocuments(),
    exchangeProposals: await ExchangeProposal.countDocuments(),
    approvals: await Approval.countDocuments(),
    auditEntries: await AuditEntry.countDocuments(),
  };
  if (managedConnection) {
    await disconnectDatabase();
  }
  return counts;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const clean = args.includes('--clean');
  const inputArg = args.find((a) => a.startsWith('--input='));
  const inputPath = inputArg ? inputArg.split('=')[1] : null;
  migratePostgresToMongo({ inputPath, clean })
    .then((counts) => {
      console.log('PostgreSQL -> MongoDB migration completed:', JSON.stringify(counts, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err.message);
      process.exit(1);
    });
}

module.exports = { migratePostgresToMongo, mapProposalStatus, mapAccountStatus };
