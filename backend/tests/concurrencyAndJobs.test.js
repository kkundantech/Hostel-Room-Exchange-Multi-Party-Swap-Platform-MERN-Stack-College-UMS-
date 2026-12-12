const request = require('supertest');
const createApp = require('../src/app');
const User = require('../src/models/User');
const StudentProfile = require('../src/models/StudentProfile');
const Hostel = require('../src/models/Hostel');
const HostelBlock = require('../src/models/HostelBlock');
const Room = require('../src/models/Room');
const Bed = require('../src/models/Bed');
const RoomAllocation = require('../src/models/RoomAllocation');
const ExchangeRequest = require('../src/models/ExchangeRequest');
const ExchangeProposal = require('../src/models/ExchangeProposal');
const { expireStaleProposals, expireStaleRequests } = require('../src/jobs/exchangeJobs');
const { signJwtTokens } = require('../src/services/auth.service');

const app = createApp();

describe('Phase 7 Concurrency Guards, Reconciliation, Analytics, Integrations & Jobs', () => {
  test('Concurrent Promise.all approvals on the same proposal allow exactly ONE winner without double-execution', async () => {
    const bh1 = await Hostel.create({ name: 'Boys Hostel 1', code: 'BH1', hostel_category: 'BOYS' });
    const blk = await HostelBlock.create({ hostel: bh1._id, name: 'Block A', gender_restriction: 'BOYS' });
    const rm1 = await Room.create({ block: blk._id, hostel: bh1._id, room_number: '101', floor: 1, capacity: 2 });
    const rm2 = await Room.create({ block: blk._id, hostel: bh1._id, room_number: '102', floor: 1, capacity: 2 });
    const bed1 = await Bed.create({ room: rm1._id, bed_number: 'A' });
    const bed2 = await Bed.create({ room: rm2._id, bed_number: 'A' });

    const admin = await User.create({
      username: 'conc_admin',
      email: 'conc_admin@hostel.edu',
      password: 'Password@1234',
      role: 'HOSTEL_ADMIN',
      account_status: 'ACTIVE',
    });
    const adminToken = signJwtTokens(admin).access;

    const s1 = await User.create({
      username: '12390001',
      email: 'c1@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '12390001',
      account_status: 'ACTIVE',
    });
    const s2 = await User.create({
      username: '12390002',
      email: 'c2@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '12390002',
      account_status: 'ACTIVE',
    });

    await StudentProfile.create([
      { user: s1._id, roll_number: '12390001', gender: 'MALE', hostel_category: 'BOYS' },
      { user: s2._id, roll_number: '12390002', gender: 'MALE', hostel_category: 'BOYS' },
    ]);
    await RoomAllocation.create([
      { student: s1._id, bed: bed1._id, allocated_at: new Date(Date.now() - 45 * 86400000), is_active: true },
      { student: s2._id, bed: bed2._id, allocated_at: new Date(Date.now() - 45 * 86400000), is_active: true },
    ]);

    const r1 = await ExchangeRequest.create({ student: s1._id, current_bed: bed1._id, status: 'MATCHED' });
    const r2 = await ExchangeRequest.create({ student: s2._id, current_bed: bed2._id, status: 'MATCHED' });

    const prop = await ExchangeProposal.create({
      cycle_length: 2,
      status: 'PENDING_APPROVAL',
      expires_at: new Date(Date.now() + 86400000),
      participants: [
        {
          step_order: 0,
          student: s1._id,
          exchange_request: r1._id,
          current_bed: bed1._id,
          proposed_bed: bed2._id,
          current_bed_label: 'BH1/Block A/101/A',
          proposed_bed_label: 'BH1/Block A/102/A',
          accepted: true,
        },
        {
          step_order: 1,
          student: s2._id,
          exchange_request: r2._id,
          current_bed: bed2._id,
          proposed_bed: bed1._id,
          current_bed_label: 'BH1/Block A/102/A',
          proposed_bed_label: 'BH1/Block A/101/A',
          accepted: true,
        },
      ],
    });

    // Fire 5 simultaneous approval HTTP calls
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/v1/approvals/${prop._id}/approve/`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ remarks: 'Race test' })
      )
    );

    const successCount = responses.filter((r) => r.status === 200).length;
    const rejectedCount = responses.filter((r) => r.status === 400 || r.status === 409).length;
    expect(successCount).toBe(1);
    expect(rejectedCount).toBe(4);

    // Reconciliation check: exactly 2 active allocations, no duplicate beds or students
    const active = await RoomAllocation.find({ is_active: true });
    expect(active).toHaveLength(2);
    expect(new Set(active.map((a) => String(a.student))).size).toBe(2);
    expect(new Set(active.map((a) => String(a.bed))).size).toBe(2);
  });

  test('Analytics, Reports CSV, Integrations & Cron Expiry Sweeps behave deterministically', async () => {
    const bh1 = await Hostel.create({ name: 'Boys Hostel 1', code: 'BH1', hostel_category: 'BOYS' });
    const blk = await HostelBlock.create({ hostel: bh1._id, name: 'Block A', gender_restriction: 'BOYS' });
    const rm1 = await Room.create({ block: blk._id, hostel: bh1._id, room_number: '101', floor: 1, capacity: 2 });
    const bed1 = await Bed.create({ room: rm1._id, bed_number: 'A' });
    const bed2 = await Bed.create({ room: rm1._id, bed_number: 'B' });

    const admin = await User.create({
      username: 'rep_admin',
      email: 'rep_admin@hostel.edu',
      password: 'Password@1234',
      role: 'HOSTEL_ADMIN',
      account_status: 'ACTIVE',
    });
    const token = signJwtTokens(admin).access;

    const u1 = await User.create({
      username: '12399001',
      email: 'exp1@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '12399001',
      account_status: 'ACTIVE',
    });

    const matchedReq = await ExchangeRequest.create({ student: u1._id, current_bed: bed1._id, status: 'MATCHED' });
    await ExchangeProposal.create({
      cycle_length: 2,
      status: 'PENDING_ACCEPTANCE',
      expires_at: new Date(Date.now() - 60000), // Already expired!
      participants: [
        {
          step_order: 0,
          student: u1._id,
          exchange_request: matchedReq._id,
          current_bed: bed1._id,
          proposed_bed: bed2._id,
          current_bed_label: 'BH1/A/101/A',
          proposed_bed_label: 'BH1/A/101/B',
        },
        {
          step_order: 1,
          student: u1._id,
          exchange_request: matchedReq._id,
          current_bed: bed2._id,
          proposed_bed: bed1._id,
          current_bed_label: 'BH1/A/101/B',
          proposed_bed_label: 'BH1/A/101/A',
        },
      ],
    });

    const expiredProposals = await expireStaleProposals();
    expect(expiredProposals).toBe(1);
    const refreshedReq = await ExchangeRequest.findById(matchedReq._id);
    expect(refreshedReq.status).toBe('OPEN');

    // Expire past-due OPEN request
    refreshedReq.expires_at = new Date(Date.now() - 60000);
    await refreshedReq.save();
    expect(await expireStaleRequests()).toBe(1);

    // Analytics & Reports endpoints
    const anRes = await request(app).get('/api/v1/admin/analytics/').set('Authorization', `Bearer ${token}`);
    expect(anRes.status).toBe(200);
    expect(anRes.body.by_cycle_length).toHaveLength(4);
    expect(anRes.body.hostel_stats[0].code).toBe('BH1');
    expect(anRes.body.hostel_stats[0].hostel_code).toBe('BH1');
    expect(anRes.body.hostel_stats[0].hostel_name).toBeTruthy();
    expect(anRes.body.exchange_requests).toBeDefined();
    expect(anRes.body.proposals).toBeDefined();

    const trRes = await request(app).get('/api/v1/admin/analytics/trend/').set('Authorization', `Bearer ${token}`);
    expect(trRes.status).toBe(200);
    expect(trRes.body.trend).toHaveLength(6);

    const repRes = await request(app).post('/api/v1/admin/reports/').set('Authorization', `Bearer ${token}`).send({});
    expect(repRes.status).toBe(200);
    expect(repRes.body.summary_metrics).toBeTruthy();

    const csvRep = await request(app).get('/api/v1/admin/reports/export-csv/').set('Authorization', `Bearer ${token}`);
    expect(csvRep.status).toBe(200);
    expect(csvRep.text).toContain('BH1');

    // Integrations endpoints
    const p03 = await request(app).post('/api/v1/admin/integrations/p03/sync/').set('Authorization', `Bearer ${token}`);
    expect(p03.status).toBe(200);
    expect(p03.body.status).toBe('SUCCESS');

    const mailTest = await request(app)
      .post('/api/v1/admin/integrations/email/test/')
      .set('Authorization', `Bearer ${token}`)
      .send({ recipient: 'check@hostel.edu' });
    expect(mailTest.status).toBe(200);
  });
});
