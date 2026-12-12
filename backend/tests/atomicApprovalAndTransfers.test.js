const request = require('supertest');
const createApp = require('../src/app');
const User = require('../src/models/User');
const StudentProfile = require('../src/models/StudentProfile');
const WardenProfile = require('../src/models/WardenProfile');
const Hostel = require('../src/models/Hostel');
const HostelBlock = require('../src/models/HostelBlock');
const Room = require('../src/models/Room');
const Bed = require('../src/models/Bed');
const RoomAllocation = require('../src/models/RoomAllocation');
const ExchangeRequest = require('../src/models/ExchangeRequest');
const ExchangeProposal = require('../src/models/ExchangeProposal');
const TransferRecord = require('../src/models/TransferRecord');
const { approveProposal } = require('../src/services/approval.service');
const { signJwtTokens } = require('../src/services/auth.service');

const app = createApp();

describe('Phase 7 Two-Phase Atomic Swap Execution, Direct Vacant Bed Approval & PDF/CSV Transfers', () => {
  test('4-way atomic cycle approval swaps all beds cleanly, creates Approval & TransferRecords, and serves PDF/CSV', async () => {
    const bh1 = await Hostel.create({ name: 'Boys Hostel 1', code: 'BH1', hostel_category: 'BOYS' });
    const blk = await HostelBlock.create({ hostel: bh1._id, name: 'Block A', gender_restriction: 'BOYS' });

    const warden = await User.create({
      username: 'W301',
      email: 'w301@hostel.edu',
      password: 'Password@1234',
      role: 'WARDEN',
      first_name: 'Warden',
      last_name: 'One',
      account_status: 'ACTIVE',
    });
    await WardenProfile.create({ user: warden._id, employee_id: 'W301', assigned_hostels: [bh1._id] });
    const wardenToken = signJwtTokens(warden).access;

    const students = [];
    const beds = [];
    for (let i = 0; i < 4; i += 1) {
      const rm = await Room.create({ block: blk._id, hostel: bh1._id, room_number: `10${i + 1}`, floor: 1, capacity: 2 });
      const bed = await Bed.create({ room: rm._id, bed_number: 'A' });
      beds.push(bed);
      const u = await User.create({
        username: `1237000${i + 1}`,
        email: `swap${i + 1}@hostel.edu`,
        password: 'Password@1234',
        first_name: `Student${i + 1}`,
        role: 'STUDENT',
        registration_number: `1237000${i + 1}`,
        account_status: 'ACTIVE',
      });
      await StudentProfile.create({ user: u._id, roll_number: u.registration_number, gender: 'MALE', hostel_category: 'BOYS' });
      await RoomAllocation.create({
        student: u._id,
        bed: bed._id,
        allocated_at: new Date(Date.now() - 45 * 86400000),
        is_active: true,
      });
      const reqDoc = await ExchangeRequest.create({
        student: u._id,
        current_bed: bed._id,
        preferred_hostel: bh1._id,
        status: 'MATCHED',
      });
      students.push({ user: u, token: signJwtTokens(u).access, reqDoc, oldBed: bed });
    }

    // Create unanimously accepted 4-way proposal
    const proposal = await ExchangeProposal.create({
      cycle_length: 4,
      status: 'PENDING_APPROVAL',
      expires_at: new Date(Date.now() + 86400000),
      participants: students.map((s, idx) => {
        const nextBed = beds[(idx + 1) % 4];
        return {
          step_order: idx,
          student: s.user._id,
          exchange_request: s.reqDoc._id,
          current_bed: s.oldBed._id,
          proposed_bed: nextBed._id,
          current_bed_label: `BH1/Block A/10${idx + 1}/A`,
          proposed_bed_label: `BH1/Block A/10${((idx + 1) % 4) + 1}/A`,
          accepted: true,
          declined: false,
          responded_at: new Date(),
        };
      }),
    });

    // Execute fault-injected approval first -> MUST roll back cleanly keeping initial beds intact!
    await expect(
      approveProposal({
        proposalId: proposal._id,
        approverUser: warden,
        remarks: 'Crash check',
        forceFailAfterPhase1: true,
      })
    ).rejects.toThrow();

    // Verify rollback preserved initial allocations & unlocked proposal
    for (let i = 0; i < 4; i += 1) {
      const alloc = await RoomAllocation.findOne({ student: students[i].user._id, is_active: true });
      expect(String(alloc.bed)).toBe(String(beds[i]._id));
    }
    const unlockedProp = await ExchangeProposal.findById(proposal._id);
    expect(unlockedProp.status).toBe('PENDING_APPROVAL');
    expect(unlockedProp.execution_lock).toBeNull();

    // Now execute genuine HTTP warden approval!
    const approveRes = await request(app)
      .post(`/api/v1/approvals/${proposal._id}/approve/`)
      .set('Authorization', `Bearer ${wardenToken}`)
      .send({ remarks: 'Approved 4-way swap' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.status).toBe('APPROVED');

    // Verify rotated beds cleanly assigned
    for (let i = 0; i < 4; i += 1) {
      const active = await RoomAllocation.findOne({ student: students[i].user._id, is_active: true });
      expect(String(active.bed)).toBe(String(beds[(i + 1) % 4]._id));
    }

    const activeTotal = await RoomAllocation.countDocuments({ is_active: true });
    expect(activeTotal).toBe(4);

    // Transfers list + PDF certificate download
    const trList = await request(app)
      .get('/api/v1/transfers/')
      .set('Authorization', `Bearer ${students[0].token}`);
    expect(trList.status).toBe(200);
    expect(trList.body.results).toHaveLength(1);
    expect(trList.body.results[0].from_bed_label).toBeTruthy();

    const pdfRes = await request(app)
      .get(`/api/v1/transfers/${trList.body.results[0].id}/letter/`)
      .set('Authorization', `Bearer ${students[0].token}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.toString('utf8', 0, 4)).toBe('%PDF');

    // Student 2 cannot download Student 1's PDF letter (IDOR)
    const idorPdf = await request(app)
      .get(`/api/v1/transfers/${trList.body.results[0].id}/letter/`)
      .set('Authorization', `Bearer ${students[1].token}`);
    expect(idorPdf.status).toBe(403);

    // Warden CSV export works
    const csvRes = await request(app)
      .get('/api/v1/transfers/export-csv/')
      .set('Authorization', `Bearer ${wardenToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('Transfer ID');
  });

  test('Direct vacant bed approval enforces scope, gender isolation, and bed vacancy', async () => {
    const bh1 = await Hostel.create({ name: 'Boys Hostel 1', code: 'BH1', hostel_category: 'BOYS' });
    const gh1 = await Hostel.create({ name: 'Girls Hostel 1', code: 'GH1', hostel_category: 'GIRLS' });
    const bBlk = await HostelBlock.create({ hostel: bh1._id, name: 'Block A', gender_restriction: 'BOYS' });
    const gBlk = await HostelBlock.create({ hostel: gh1._id, name: 'Block A', gender_restriction: 'GIRLS' });

    const rm1 = await Room.create({ block: bBlk._id, hostel: bh1._id, room_number: '101', floor: 1, capacity: 2 });
    const [curBed, vacantBoyBed] = await Promise.all([
      Bed.create({ room: rm1._id, bed_number: 'A' }),
      Bed.create({ room: rm1._id, bed_number: 'B' }),
    ]);

    const gRm = await Room.create({ block: gBlk._id, hostel: gh1._id, room_number: '101', floor: 1, capacity: 2 });
    const girlBed = await Bed.create({ room: gRm._id, bed_number: 'A' });

    const wardenBH1 = await User.create({
      username: 'WBH1',
      email: 'wbh1@hostel.edu',
      password: 'Password@1234',
      role: 'WARDEN',
      account_status: 'ACTIVE',
    });
    await WardenProfile.create({ user: wardenBH1._id, employee_id: 'WBH1', assigned_hostels: [bh1._id] });

    const wardenGH1 = await User.create({
      username: 'WGH1',
      email: 'wgh1@hostel.edu',
      password: 'Password@1234',
      role: 'WARDEN',
      account_status: 'ACTIVE',
    });
    await WardenProfile.create({ user: wardenGH1._id, employee_id: 'WGH1', assigned_hostels: [gh1._id] });

    const stu = await User.create({
      username: '12380001',
      email: 'dir1@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '12380001',
      account_status: 'ACTIVE',
    });
    await StudentProfile.create({ user: stu._id, roll_number: '12380001', gender: 'MALE', hostel_category: 'BOYS' });
    await RoomAllocation.create({
      student: stu._id,
      bed: curBed._id,
      allocated_at: new Date(Date.now() - 45 * 86400000),
      is_active: true,
    });

    const openReq = await ExchangeRequest.create({
      student: stu._id,
      current_bed: curBed._id,
      preferred_hostel: bh1._id,
      status: 'OPEN',
    });

    // Out-of-scope warden (GH1) blocked (403)
    const scopeFail = await request(app)
      .post(`/api/v1/exchange-requests/${openReq._id}/approve/`)
      .set('Authorization', `Bearer ${signJwtTokens(wardenGH1).access}`)
      .send({ target_bed_id: String(vacantBoyBed._id), remarks: 'Unauthorized scope' });
    expect(scopeFail.status).toBe(403);

    // Cross-gender target bed blocked (400)
    const genderFail = await request(app)
      .post(`/api/v1/exchange-requests/${openReq._id}/approve/`)
      .set('Authorization', `Bearer ${signJwtTokens(wardenBH1).access}`)
      .send({ target_bed_id: String(girlBed._id) });
    expect(genderFail.status).toBe(400);

    // Valid BH1 warden direct vacant bed allocation succeeds!
    const okApprove = await request(app)
      .post(`/api/v1/exchange-requests/${openReq._id}/approve/`)
      .set('Authorization', `Bearer ${signJwtTokens(wardenBH1).access}`)
      .send({ target_bed_id: String(vacantBoyBed._id), remarks: 'Assigned free bunk B' });
    expect(okApprove.status).toBe(200);

    const activeAlloc = await RoomAllocation.findOne({ student: stu._id, is_active: true });
    expect(String(activeAlloc.bed)).toBe(String(vacantBoyBed._id));
    expect(await TransferRecord.countDocuments({ student: stu._id, transfer_type: 'DIRECT' })).toBe(1);
  });
});
