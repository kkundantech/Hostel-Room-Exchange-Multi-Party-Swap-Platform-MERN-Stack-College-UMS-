const request = require('supertest');
const createApp = require('../src/app');
const User = require('../src/models/User');
const Hostel = require('../src/models/Hostel');
const RoomAllocation = require('../src/models/RoomAllocation');
const { signJwtTokens } = require('../src/services/auth.service');

const app = createApp();

async function createActor(role, extra = {}) {
  const user = await User.create({
    username: extra.username || `${role.toLowerCase()}_actor`,
    email: extra.email || `${role.toLowerCase()}@hostel.edu`,
    password: 'Password@1234',
    role,
    first_name: role,
    account_status: 'ACTIVE',
    registration_number: extra.registration_number || null,
  });
  const tokens = signJwtTokens(user);
  return { user, token: tokens.access };
}

describe('Phase 6 Admin Pre-Authorization Rosters & Super Admin Governance', () => {
  test('RBAC blocks students from admin rosters and blocks hostel admins from super-admin endpoints', async () => {
    const student = await createActor('STUDENT', {
      username: '12301111',
      registration_number: '12301111',
    });
    const admin = await createActor('HOSTEL_ADMIN');

    const res1 = await request(app)
      .post('/api/v1/admin/authorized-students/')
      .set('Authorization', `Bearer ${student.token}`)
      .send({});
    expect(res1.status).toBe(403);

    const res2 = await request(app)
      .get('/api/v1/super-admin/authorized-identities/')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(res2.status).toBe(403);
  });

  test('Single-warden-per-hostel policy blocks conflicting warden and frees hostel upon unassign', async () => {
    const admin = await createActor('HOSTEL_ADMIN');
    const bh1 = await Hostel.create({ name: 'Boys Hostel 1', code: 'BH1', hostel_category: 'BOYS' });

    const w1 = await request(app)
      .post('/api/v1/admin/authorized-wardens/')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        warden_id: 'W201',
        email: 'w201@hostel.edu',
        full_name: 'Warden One',
        role: 'WARDEN',
        assigned_hostels: [String(bh1._id)],
      });
    expect(w1.status).toBe(201);

    const w2Conflict = await request(app)
      .post('/api/v1/admin/authorized-wardens/')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        warden_id: 'W202',
        email: 'w202@hostel.edu',
        full_name: 'Warden Two',
        role: 'WARDEN',
        assigned_hostels: [String(bh1._id)],
      });
    expect(w2Conflict.status).toBe(400);
    expect(w2Conflict.body.detail).toContain('already assigned');

    const unassign = await request(app)
      .post(`/api/v1/admin/authorized-wardens/${w1.body.id}/unassign-hostel/`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ hostel_code: 'BH1' });
    expect(unassign.status).toBe(200);
    expect(unassign.body.assigned_hostels).toHaveLength(0);

    const w2Success = await request(app)
      .post('/api/v1/admin/authorized-wardens/')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        warden_id: 'W202',
        email: 'w202@hostel.edu',
        full_name: 'Warden Two',
        role: 'WARDEN',
        assigned_hostels: ['BH1'],
      });
    expect(w2Success.status).toBe(201);
  });

  test('Admin student CSV import, bed occupancy guard, and room deallocation', async () => {
    const admin = await createActor('HOSTEL_ADMIN');

    const csvRes = await request(app)
      .post('/api/v1/admin/authorized-students/import/')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        csv_text:
          'registration_number,full_name,email,gender,approved_eligibility,initial_hostel_code,initial_room,initial_bed\n' +
          '12310001,Student One,s10001@hostel.edu,MALE,BOYS,BH1,105,A\n' +
          '12310002,Student Two,s10002@hostel.edu,MALE,BOYS,BH1,105,A\n' +
          'BAD,,invalid\n',
      });
    expect(csvRes.status).toBe(200);
    expect(csvRes.body.created_count).toBe(1);
    expect(csvRes.body.skipped_count).toBe(2); // row 2 blocked by bed 105-A conflict, row 3 invalid email

    const listRes = await request(app)
      .get('/api/v1/admin/authorized-students/')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(listRes.status).toBe(200);
    const s1 = listRes.body.results.find((s) => s.registration_number === '12310001');
    expect(s1).toBeTruthy();

    // Activate via DB user creation & sync check then deallocate room
    const dealloc = await request(app)
      .post(`/api/v1/admin/authorized-students/${s1.id}/deallocate-room/`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'Manual room clear' });
    expect(dealloc.status).toBe(200);
    expect(dealloc.body.student.initial_room).toBe('');
  });

  test('Super Admin lifecycle: create identities, CSV multipart upload, resend OTP without leaking OTP, suspend & reactivate', async () => {
    const sa = await createActor('SUPER_ADMIN');

    // Multipart CSV import
    const csvBuffer = Buffer.from(
      'registration_number,name,email,eligibility,gender,department,year\n' +
        '12320001,Bulk Alice,alice.bulk@hostel.edu,GIRLS,FEMALE,CSE,2\n'
    );
    const bulkRes = await request(app)
      .post('/api/v1/super-admin/authorized-identities/import-csv/')
      .set('Authorization', `Bearer ${sa.token}`)
      .attach('file', csvBuffer, { filename: 'students.csv', contentType: 'text/csv' });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.created_count).toBe(1);

    // Create Admin identity
    const admRes = await request(app)
      .post('/api/v1/super-admin/authorized-identities/admins/')
      .set('Authorization', `Bearer ${sa.token}`)
      .send({
        staff_id: 'ADM501',
        full_name: 'Dean Housing',
        email: 'dean.housing@hostel.edu',
        role: 'DEAN',
        permissions: ['VIEW_AUDIT_LOGS'],
      });
    expect(admRes.status).toBe(201);
    expect(admRes.body.name).toBe('Dean Housing');
    expect(admRes.body.activation_status).toBe('INVITED');
    expect(admRes.body.authorization_status).toBe('ACTIVE');

    // Filter identities by activation_status & rename using name alias
    const filteredList = await request(app)
      .get('/api/v1/super-admin/authorized-identities/?activation_status=INVITED')
      .set('Authorization', `Bearer ${sa.token}`);
    expect(filteredList.status).toBe(200);
    expect(filteredList.body.results.some((x) => x.institution_id === 'ADM501')).toBe(true);

    const renameRes = await request(app)
      .patch(`/api/v1/super-admin/authorized-identities/${admRes.body.id}/`)
      .set('Authorization', `Bearer ${sa.token}`)
      .send({ name: 'Dean Housing Updated' });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.full_name).toBe('Dean Housing Updated');
    expect(renameRes.body.name).toBe('Dean Housing Updated');

    // Resend invitation must NOT expose raw OTP
    const resendRes = await request(app)
      .post(`/api/v1/super-admin/authorized-identities/${admRes.body.id}/resend-invitation/`)
      .set('Authorization', `Bearer ${sa.token}`);
    expect(resendRes.status).toBe(200);
    expect(resendRes.body.otp).toBeUndefined();
    expect(resendRes.body.active_otp).toBeUndefined();

    // Create active student account to test suspend -> revoke JWT -> reactivate
    const stu = await createActor('STUDENT', {
      username: '12320099',
      email: 'stu20099@hostel.edu',
      registration_number: '12320099',
    });

    const suspendRes = await request(app)
      .post(`/api/v1/super-admin/accounts/${stu.user.id}/suspend/`)
      .set('Authorization', `Bearer ${sa.token}`);
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.account_status).toBe('SUSPENDED');

    // Suspended user's existing JWT fails immediately
    const blockedMe = await request(app)
      .get('/api/v1/auth/me/')
      .set('Authorization', `Bearer ${stu.token}`);
    expect(blockedMe.status).toBe(401);

    const reactivateRes = await request(app)
      .post(`/api/v1/super-admin/accounts/${stu.user.id}/reactivate/`)
      .set('Authorization', `Bearer ${sa.token}`);
    expect(reactivateRes.status).toBe(200);

    // Metrics & Audit logs
    const metricsRes = await request(app)
      .get('/api/v1/super-admin/metrics/')
      .set('Authorization', `Bearer ${sa.token}`);
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.total_identities).toBeGreaterThanOrEqual(2);
    expect(metricsRes.body.total_authorized).toBe(metricsRes.body.total_identities);
    expect(metricsRes.body.by_role).toBeDefined();
    expect(typeof metricsRes.body.by_role.students).toBe('number');
    expect(metricsRes.body.by_status).toBeDefined();
    expect(typeof metricsRes.body.by_status.active).toBe('number');

    const auditRes = await request(app)
      .get('/api/v1/super-admin/audit-logs/?limit=6')
      .set('Authorization', `Bearer ${sa.token}`);
    expect(auditRes.status).toBe(200);
    expect(Array.isArray(auditRes.body)).toBe(true);
    expect(auditRes.body.length).toBeGreaterThan(0);
    expect(auditRes.body.length).toBeLessThanOrEqual(6);
  });
});
