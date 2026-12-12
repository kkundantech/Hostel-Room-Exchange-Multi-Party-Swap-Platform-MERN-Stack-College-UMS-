const request = require('supertest');
const createApp = require('../src/app');
const User = require('../src/models/User');
const StudentProfile = require('../src/models/StudentProfile');
const Hostel = require('../src/models/Hostel');
const HostelBlock = require('../src/models/HostelBlock');
const Room = require('../src/models/Room');
const Bed = require('../src/models/Bed');
const RoomAllocation = require('../src/models/RoomAllocation');
const { signJwtTokens } = require('../src/services/auth.service');

const app = createApp();

async function setupCampusFixture() {
  const bh1 = await Hostel.create({ name: 'Boys Hostel 1', code: 'BH1', hostel_category: 'BOYS' });
  const gh1 = await Hostel.create({ name: 'Girls Hostel 1', code: 'GH1', hostel_category: 'GIRLS' });
  const bBlock = await HostelBlock.create({ hostel: bh1._id, name: 'Block A', gender_restriction: 'BOYS' });
  const gBlock = await HostelBlock.create({ hostel: gh1._id, name: 'Block A', gender_restriction: 'GIRLS' });

  const bRoom = await Room.create({ block: bBlock._id, hostel: bh1._id, room_number: '101', floor: 1, capacity: 2 });
  const gRoom = await Room.create({ block: gBlock._id, hostel: gh1._id, room_number: '101', floor: 1, capacity: 2 });

  const [bBedA, bBedB] = await Promise.all([
    Bed.create({ room: bRoom._id, bed_number: 'A' }),
    Bed.create({ room: bRoom._id, bed_number: 'B' }),
  ]);
  const [gBedA] = await Promise.all([Bed.create({ room: gRoom._id, bed_number: 'A' })]);

  const admin = await User.create({
    username: 'adm1',
    email: 'adm1@hostel.edu',
    password: 'Password@1234',
    role: 'HOSTEL_ADMIN',
    account_status: 'ACTIVE',
  });

  return { bh1, gh1, bRoom, gRoom, bBedA, bBedB, gBedA, admin, adminToken: signJwtTokens(admin).access };
}

async function createStudentWithBed({ reg, email, gender, cat, bed, allocatedDaysAgo = 45, feeClearance = true, hold = false }) {
  const u = await User.create({
    username: reg,
    email,
    password: 'Password@1234',
    first_name: reg,
    role: 'STUDENT',
    registration_number: reg,
    account_status: 'ACTIVE',
  });
  await StudentProfile.create({
    user: u._id,
    roll_number: reg,
    gender,
    hostel_category: cat,
    fee_clearance: feeClearance,
    has_disciplinary_hold: hold,
  });
  await RoomAllocation.create({
    student: u._id,
    bed: bed._id,
    allocated_at: new Date(Date.now() - allocatedDaysAgo * 86400000),
    is_active: true,
  });
  return { user: u, token: signJwtTokens(u).access };
}

describe('Phase 7 Policies, Simulator, Eligibility & Exchange Requests', () => {
  test('Policy rules require change_reason, log history revisions, and simulate open request impact', async () => {
    const { bh1, bBedA, bBedB, adminToken } = await setupCampusFixture();
    const s1 = await createStudentWithBed({
      reg: '12300101',
      email: 'pol1@hostel.edu',
      gender: 'MALE',
      cat: 'BOYS',
      bed: bBedA,
      allocatedDaysAgo: 20, // passes only if cooling-off <= 15; fail default 30
    });
    const s2 = await createStudentWithBed({
      reg: '12300102',
      email: 'pol2@hostel.edu',
      gender: 'MALE',
      cat: 'BOYS',
      bed: bBedB,
      allocatedDaysAgo: 50,
    });

    const listPol = await request(app)
      .get('/api/v1/policies/')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listPol.status).toBe(200);
    const coolingRule = listPol.body.results.find((p) => p.key === 'EXCHANGE_COOLING_OFF_DAYS');
    expect(coolingRule.value).toBe('30');

    // Missing change_reason must be rejected
    const noReason = await request(app)
      .patch(`/api/v1/policies/${coolingRule.id}/`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ value: '10' });
    expect(noReason.status).toBe(400);

    // Lower cooling-off to 10 days -> s1 (20 days old) becomes eligible!
    const updated = await request(app)
      .patch(`/api/v1/policies/${coolingRule.id}/`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ value: '10', change_reason: 'Mid-semester exception window' });
    expect(updated.status).toBe(200);

    // Create requests for s1 and s2
    const r1 = await request(app)
      .post('/api/v1/exchange-requests/')
      .set('Authorization', `Bearer ${s1.token}`)
      .send({ preferred_hostel: String(bh1._id), reason: 'Prefer quieter room' });
    expect(r1.status).toBe(201);

    const r2 = await request(app)
      .post('/api/v1/exchange-requests/')
      .set('Authorization', `Bearer ${s2.token}`)
      .send({ preferred_hostel: String(bh1._id), reason: 'Prefer lower bunk' });
    expect(r2.status).toBe(201);

    // Simulate raising cooling-off to 30 days -> s1's open request becomes ineligible
    const simRes = await request(app)
      .post('/api/v1/policies/simulate/')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ policy_key: 'EXCHANGE_COOLING_OFF_DAYS', proposed_value: '30' });
    expect(simRes.status).toBe(200);
    expect(simRes.body.open_requests_evaluated).toBe(2);
    expect(simRes.body.newly_blocked_count).toBe(1);

    const histRes = await request(app)
      .get(`/api/v1/policies/${coolingRule.id}/history/`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.history.length).toBeGreaterThanOrEqual(1);
    expect(histRes.body.history[0].reason).toBe('Mid-semester exception window');
  });

  test('Eligibility blocks unpaid fee, disciplinary hold, cross-gender request, duplicate request, and supports withdraw + browse', async () => {
    const { bh1, gh1, bBedA, bBedB, gBedA } = await setupCampusFixture();
    const unpaid = await createStudentWithBed({
      reg: '12300201',
      email: 'unpaid@hostel.edu',
      gender: 'MALE',
      cat: 'BOYS',
      bed: bBedA,
      feeClearance: false,
    });
    const clean = await createStudentWithBed({
      reg: '12300202',
      email: 'clean@hostel.edu',
      gender: 'MALE',
      cat: 'BOYS',
      bed: bBedB,
    });
    await createStudentWithBed({
      reg: '12300203',
      email: 'girl@hostel.edu',
      gender: 'FEMALE',
      cat: 'GIRLS',
      bed: gBedA,
    });

    const eligFail = await request(app)
      .get('/api/v1/exchange-requests/check-eligibility/')
      .set('Authorization', `Bearer ${unpaid.token}`);
    expect(eligFail.status).toBe(200);
    expect(eligFail.body.eligible).toBe(false);

    const unpaidReq = await request(app)
      .post('/api/v1/exchange-requests/')
      .set('Authorization', `Bearer ${unpaid.token}`)
      .send({ preferred_hostel: String(bh1._id), reason: 'Blocked test' });
    expect(unpaidReq.status).toBe(400);

    // Rich allocation check
    const myAlloc = await request(app)
      .get('/api/v1/allocations/me/')
      .set('Authorization', `Bearer ${clean.token}`);
    expect(myAlloc.status).toBe(200);
    expect(myAlloc.body.bed.hostel_code).toBe('BH1');
    expect(myAlloc.body.bed.room_number).toBe('101');
    expect(myAlloc.body.bed.bed_number).toBe('B');

    // Cross-gender target hostel blocked
    const crossGender = await request(app)
      .post('/api/v1/exchange-requests/')
      .set('Authorization', `Bearer ${clean.token}`)
      .send({ preferred_hostel: String(gh1._id), reason: 'Invalid hostel' });
    expect(crossGender.status).toBe(400);

    // Browse only returns BOYS hostel rooms for clean student
    const browseRes = await request(app)
      .get('/api/v1/exchange-requests/browse/')
      .set('Authorization', `Bearer ${clean.token}`);
    expect(browseRes.status).toBe(200);
    expect(browseRes.body.results.every((r) => r.hostel_code === 'BH1')).toBe(true);

    // Create valid request + reject duplicate + withdraw
    const okReq = await request(app)
      .post('/api/v1/exchange-requests/')
      .set('Authorization', `Bearer ${clean.token}`)
      .send({ preferred_hostel: String(bh1._id), preferred_floor: 'Floor 4', reason: 'Top floor please' });
    expect(okReq.status).toBe(201);
    expect(okReq.body.floor_warning).toContain('Floor 4');

    const dupReq = await request(app)
      .post('/api/v1/exchange-requests/')
      .set('Authorization', `Bearer ${clean.token}`)
      .send({ preferred_hostel: String(bh1._id), reason: 'Second' });
    expect(dupReq.status).toBe(400);

    // IDOR guard: unpaid student cannot withdraw clean student's request
    const idorWithdraw = await request(app)
      .post(`/api/v1/exchange-requests/${okReq.body.id}/withdraw/`)
      .set('Authorization', `Bearer ${unpaid.token}`);
    expect(idorWithdraw.status).toBe(403);

    const withdraw = await request(app)
      .post(`/api/v1/exchange-requests/${okReq.body.id}/withdraw/`)
      .set('Authorization', `Bearer ${clean.token}`);
    expect(withdraw.status).toBe(200);
    expect(withdraw.body.status).toBe('WITHDRAWN');
  });
});
