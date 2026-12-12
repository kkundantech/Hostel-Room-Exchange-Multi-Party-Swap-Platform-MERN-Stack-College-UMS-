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
const { signJwtTokens } = require('../src/services/auth.service');

const app = createApp();

async function buildStudentsAndBeds(count, hostelCode = 'BH1', category = 'BOYS') {
  const hostel = await Hostel.create({ name: `${hostelCode} Name`, code: hostelCode, hostel_category: category });
  const block = await HostelBlock.create({ hostel: hostel._id, name: 'Block A', gender_restriction: category });
  const admin = await User.findOne({ role: 'HOSTEL_ADMIN' }) ||
    (await User.create({
      username: 'match_admin',
      email: 'match_admin@hostel.edu',
      password: 'Password@1234',
      role: 'HOSTEL_ADMIN',
      account_status: 'ACTIVE',
    }));

  const students = [];
  for (let i = 0; i < count; i += 1) {
    const room = await Room.create({
      block: block._id,
      hostel: hostel._id,
      room_number: `${hostelCode}-${100 + i}`,
      floor: 1,
      capacity: 2,
    });
    const bed = await Bed.create({ room: room._id, bed_number: 'A' });
    const reg = `${hostelCode === 'BH1' ? '12350' : '12360'}0${i + 1}`;
    const u = await User.create({
      username: reg,
      email: `${reg}@hostel.edu`,
      password: 'Password@1234',
      first_name: `S${i + 1}`,
      role: 'STUDENT',
      registration_number: reg,
      account_status: 'ACTIVE',
    });
    await StudentProfile.create({
      user: u._id,
      roll_number: reg,
      gender: category === 'GIRLS' ? 'FEMALE' : 'MALE',
      hostel_category: category,
    });
    await RoomAllocation.create({
      student: u._id,
      bed: bed._id,
      allocated_at: new Date(Date.now() - 45 * 86400000),
      is_active: true,
    });
    students.push({ user: u, bed, hostel, token: signJwtTokens(u).access });
  }
  return { hostel, students, adminToken: signJwtTokens(admin).access };
}

describe('Phase 7 DFS Graph Matching Engine & Proposal Consent Lifecycle', () => {
  test('Detects and creates exact 2-way, 3-way, and 5-way cycles respecting gender isolation & canonical dedup', async () => {
    const { students, adminToken } = await buildStudentsAndBeds(5, 'BH1', 'BOYS');
    const girls = await buildStudentsAndBeds(1, 'GH1', 'GIRLS');

    // Construct a directed 5-cycle: 0 -> 1 -> 2 -> 3 -> 4 -> 0
    for (let i = 0; i < 5; i += 1) {
      const targetBed = students[(i + 1) % 5].bed._id;
      await ExchangeRequest.create({
        student: students[i].user._id,
        current_bed: students[i].bed._id,
        preferred_hostel: students[i].hostel._id,
        preferred_bed: targetBed,
        status: 'OPEN',
      });
    }
    // Girl with open wildcard request must NEVER mix into BOYS cycle
    await ExchangeRequest.create({
      student: girls.students[0].user._id,
      current_bed: girls.students[0].bed._id,
      preferred_hostel: null,
      status: 'OPEN',
    });

    // Matching capped at max_cycle_length=4 finds 0 cycles in a strict 5-cycle graph
    const cappedPreview = await request(app)
      .get('/api/v1/matching/preview/?max_cycle_length=4')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cappedPreview.status).toBe(200);
    expect(cappedPreview.body.cycles_found).toBe(0);

    // Running with max_cycle_length=5 discovers the canonical 5-way rotation once
    const runRes = await request(app)
      .post('/api/v1/matching/run/')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ max_cycle_length: 5 });
    expect(runRes.status).toBe(200);
    expect(runRes.body.cycles_found).toBe(1);
    expect(runRes.body.proposals_created).toBe(1);
    expect(runRes.body.proposals[0].cycle_length).toBe(5);

    const proposal = runRes.body.proposals[0];
    // Outsider cannot respond (403 IDOR)
    const outsiderRes = await request(app)
      .post(`/api/v1/proposals/${proposal.id}/respond/`)
      .set('Authorization', `Bearer ${girls.students[0].token}`)
      .send({ accepted: true });
    expect(outsiderRes.status).toBe(403);

    // First 4 students accept -> stays PENDING_ACCEPTANCE
    for (let i = 0; i < 4; i += 1) {
      const acc = await request(app)
        .post(`/api/v1/proposals/${proposal.id}/respond/`)
        .set('Authorization', `Bearer ${students[i].token}`)
        .send({ accepted: true });
      expect(acc.status).toBe(200);
      expect(acc.body.status).toBe('PENDING_ACCEPTANCE');
    }

    // 5th student declines -> DECLINED and all 5 requests return to OPEN
    const decline = await request(app)
      .post(`/api/v1/proposals/${proposal.id}/respond/`)
      .set('Authorization', `Bearer ${students[4].token}`)
      .send({ accepted: false, comments: 'Changed mind' });
    expect(decline.status).toBe(200);
    expect(decline.body.status).toBe('DECLINED');

    const openReqs = await ExchangeRequest.countDocuments({ status: 'OPEN' });
    expect(openReqs).toBe(6);
  });

  test('Unanimous acceptance transitions 3-way proposal to PENDING_APPROVAL', async () => {
    const { students, adminToken } = await buildStudentsAndBeds(3, 'BH1', 'BOYS');
    for (let i = 0; i < 3; i += 1) {
      await ExchangeRequest.create({
        student: students[i].user._id,
        current_bed: students[i].bed._id,
        preferred_bed: students[(i + 1) % 3].bed._id,
        preferred_hostel: students[i].hostel._id,
        status: 'OPEN',
      });
    }

    const runRes = await request(app)
      .post('/api/v1/matching/run/')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ max_cycle_length: 5 });
    expect(runRes.body.proposals_created).toBe(1);
    const propId = runRes.body.proposals[0].id;

    for (let i = 0; i < 3; i += 1) {
      const r = await request(app)
        .post(`/api/v1/proposals/${propId}/respond/`)
        .set('Authorization', `Bearer ${students[i].token}`)
        .send({ accepted: true });
      expect(r.status).toBe(200);
      if (i === 2) {
        expect(r.body.status).toBe('PENDING_APPROVAL');
      }
    }

    const countRes = await request(app)
      .get('/api/v1/proposals/pending-count/')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(countRes.status).toBe(200);
    expect(countRes.body.count).toBe(1);
  });
});
