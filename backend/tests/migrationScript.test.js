const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const models = require('../src/models');
const { migratePostgresToMongo } = require('../src/scripts/migratePostgresToMongo');

const {
  Hostel,
  HostelBlock,
  Room,
  Bed,
  User,
  AuthorizedIdentity,
  AuthorizedStudent,
  AuthorizedWarden,
  PolicyRule,
  ExchangeProposal,
  Approval,
  AuditEntry,
} = models;

describe('Phase 6 PostgreSQL-to-MongoDB Migration Script', () => {
  test('Imports PG JSON dump preserving relationships, policy types, PBKDF2 password, and audit entries', async () => {
    const salt = 'pgsalt123';
    const iter = 5000;
    const digest = crypto.pbkdf2Sync('AdminPass@123', salt, iter, 32, 'sha256').toString('base64');
    const pbkdf2Hash = `pbkdf2_sha256$${iter}$${salt}$${digest}`;

    const fixture = {
      hostels: [
        { id: 7, name: 'Boys Hostel 1', code: 'BH1', hostel_category: 'BOYS', total_blocks: 2, is_active: true },
        { id: 9, name: "Boy's Hostel", code: 'BH2', hostel_category: 'BOYS', total_blocks: 1, is_active: true },
      ],
      blocks: [
        { id: 1, hostel_id: 7, name: 'Block A', floor_count: 3, gender_restriction: 'BOYS' },
      ],
      rooms: [
        { id: 10, block_id: 1, room_number: '101', floor: 1, room_type: 'DOUBLE', capacity: 2, is_active: true, is_available_for_exchange: true },
      ],
      beds: [
        { id: 100, room_id: 10, bed_number: 'A', is_active: true },
        { id: 101, room_id: 10, bed_number: 'B', is_active: true },
      ],
      users: [
        {
          id: 64,
          email: 'sa@hostel.edu',
          password: pbkdf2Hash,
          first_name: 'Super',
          last_name: 'Admin',
          role: 'SUPER_ADMIN',
          account_status: 'ACTIVE',
          is_active: true,
          is_staff: true,
          session_version: 1,
        },
      ],
      policy_rules: [
        { id: 1, key: 'COOLING_OFF_DAYS', value: '30', value_type: 'INTEGER', description: 'Cooldown', is_active: true },
        { id: 2, key: 'REQUIRE_FEE_CLEARANCE', value: 'true', value_type: 'BOOLEAN', description: 'Fees', is_active: true },
      ],
      authorized_identities: [
        { id: 19, institution_id: 'SA001', name: 'Super Admin', trusted_email: 'sa@hostel.edu', role: 'SUPER_ADMIN', authorization_status: 'ACTIVE', activation_status: 'ACTIVE' },
        { id: 20, institution_id: 'ADM01', name: 'Hostel Admin', trusted_email: 'admin@hostel.edu', role: 'HOSTEL_ADMIN', authorization_status: 'ACTIVE', activation_status: 'PENDING_ACTIVATION' },
        { id: 21, institution_id: '22100001', name: 'Student One', trusted_email: 's1@hostel.edu', role: 'STUDENT', gender: 'MALE', eligibility_classification: 'BOYS', initial_hostel_code: 'BH1', initial_room: '101', initial_bed: 'A', authorization_status: 'ACTIVE', activation_status: 'ACTIVE' },
      ],
      authorized_students: [
        { id: 1, registration_number: '22100001', email: 's1@hostel.edu', full_name: 'Student One', gender: 'MALE', approved_eligibility: 'BOYS', initial_hostel_code: 'BH1', initial_room: '101', initial_bed: 'A', authorization_status: 'ACTIVE', is_registered: false },
      ],
      authorized_wardens: [
        { id: 1, warden_id: 'W101', email: 'w101@hostel.edu', full_name: 'Warden One', role: 'WARDEN', authorization_status: 'ACTIVE', is_registered: false },
      ],
      authorized_wardens_assigned_hostels: [
        { id: 1, authorizedwarden_id: 1, hostel_id: 7 },
      ],
      exchange_proposals: [
        { id: 1, reference_code: 'EX-2026-MIG01', status: 'COMPLETED', cycle_length: 2, expires_at: new Date().toISOString() },
      ],
      approvals: [
        { id: 1, proposal_id: 1, approver_id: 64, decision: 'APPROVED', remarks: 'Historical swap', decided_at: new Date().toISOString() },
      ],
      audit_entries: [
        { id: 1, user_id: 64, action: 'USER_LOGIN', target_type: 'User', target_id: 64, description: 'Migrated event', extra_data: { source: 'pg' } },
      ],
    };

    const tmpFile = path.join(os.tmpdir(), `pg-mig-${Date.now()}.json`);
    fs.writeFileSync(tmpFile, JSON.stringify(fixture), 'utf8');

    try {
      const counts = await migratePostgresToMongo({ inputPath: tmpFile, clean: true });
      expect(counts.hostels).toBe(2);
      expect(counts.blocks).toBe(1);
      expect(counts.rooms).toBe(1);
      expect(counts.beds).toBe(2);
      expect(counts.users).toBe(1);
      expect(counts.authorizedIdentities).toBe(3);
      expect(counts.authorizedStudents).toBe(1);
      expect(counts.authorizedWardens).toBe(1);
      expect(counts.auditEntries).toBe(1);

      const user = await User.findOne({ email: 'sa@hostel.edu' }).select('+password');
      expect(await user.comparePassword('AdminPass@123')).toBe(true);

      const orphanedStudentIdentity = await AuthorizedIdentity.findOne({ institution_id: '22100001' });
      expect(orphanedStudentIdentity.account_status).toBe('INVITED');

      const warden = await AuthorizedWarden.findOne({ warden_id: 'W101' }).populate('assigned_hostels');
      expect(warden.assigned_hostels[0].code).toBe('BH1');

      const proposal = await ExchangeProposal.findOne({ reference_code: 'EX-2026-MIG01' });
      expect(proposal.status).toBe('APPROVED');
      const approval = await Approval.findOne({ proposal: proposal._id });
      expect(approval.decision).toBe('APPROVED');
    } finally {
      fs.unlinkSync(tmpFile);
    }
  });
});
