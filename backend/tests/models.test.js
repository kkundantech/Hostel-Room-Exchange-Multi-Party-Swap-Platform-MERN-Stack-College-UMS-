const crypto = require('crypto');
const models = require('../src/models');

const {
  User,
  StudentProfile,
  Hostel,
  HostelBlock,
  Room,
  Bed,
  RoomAllocation,
  ExchangeRequest,
  Approval,
} = models;

describe('Phase 5 Mongoose Models, Encryption & Partial Unique Index Invariants', () => {
  beforeAll(async () => {
    await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  });

  test('User hashes password with bcrypt, verifies match, and strips secrets in toJSON()', async () => {
    const user = await User.create({
      username: '12300001',
      email: 'student1@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '12300001',
    });

    expect(user.password).toMatch(/^\$2[aby]\$12\$/);
    expect(await user.comparePassword('Password@1234')).toBe(true);
    expect(await user.comparePassword('WrongPass@999')).toBe(false);

    const json = user.toJSON();
    expect(json.id).toBe(user._id.toString());
    expect(json._id).toBeUndefined();
    expect(json.__v).toBeUndefined();
    expect(json.password).toBeUndefined();
  });

  test('Multiple non-student users may share null registration_number while duplicate reg numbers fail', async () => {
    await User.create({
      username: 'warden1',
      email: 'w1@hostel.edu',
      password: 'Password@1234',
      role: 'WARDEN',
      registration_number: null,
    });
    await User.create({
      username: 'admin1',
      email: 'a1@hostel.edu',
      password: 'Password@1234',
      role: 'HOSTEL_ADMIN',
      registration_number: null,
    });

    await User.create({
      username: 's1',
      email: 's1@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '99887766',
    });
    await expect(
      User.create({
        username: 's2',
        email: 's2@hostel.edu',
        password: 'Password@1234',
        role: 'STUDENT',
        registration_number: '99887766',
      })
    ).rejects.toThrow();
  });

  test('RoomAllocation partial unique index enforces 1 active allocation per student & bed while allowing history', async () => {
    const hostel = await Hostel.create({ name: 'BH1', code: 'BH1', hostel_category: 'BOYS' });
    const block = await HostelBlock.create({ hostel: hostel._id, name: 'Block A', gender_restriction: 'BOYS' });
    const room = await Room.create({ block: block._id, hostel: hostel._id, room_number: '101', floor: 1, capacity: 2 });
    const [bedA, bedB] = await Promise.all([
      Bed.create({ room: room._id, bed_number: 'A' }),
      Bed.create({ room: room._id, bed_number: 'B' }),
    ]);

    const s1 = await User.create({
      username: 'st1',
      email: 'st1@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '11111111',
    });
    const s2 = await User.create({
      username: 'st2',
      email: 'st2@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '22222222',
    });

    const alloc1 = await RoomAllocation.create({ student: s1._id, bed: bedA._id, is_active: true });

    // Second active bed for same student must fail
    await expect(
      RoomAllocation.create({ student: s1._id, bed: bedB._id, is_active: true })
    ).rejects.toThrow();

    // Second active student for same bed must fail
    await expect(
      RoomAllocation.create({ student: s2._id, bed: bedA._id, is_active: true })
    ).rejects.toThrow();

    // After releasing first allocation, reusing bedA or assigning s1 to bedB succeeds
    alloc1.is_active = false;
    alloc1.released_at = new Date();
    await alloc1.save();

    await expect(
      RoomAllocation.create({ student: s1._id, bed: bedB._id, is_active: true })
    ).resolves.toBeTruthy();
    await expect(
      RoomAllocation.create({ student: s2._id, bed: bedA._id, is_active: true })
    ).resolves.toBeTruthy();
  });

  test('ExchangeRequest partial unique index enforces 1 OPEN/MATCHED request per student while allowing history', async () => {
    const hostel = await Hostel.create({ name: 'BH2', code: 'BH2', hostel_category: 'BOYS' });
    const block = await HostelBlock.create({ hostel: hostel._id, name: 'Block A', gender_restriction: 'BOYS' });
    const room = await Room.create({ block: block._id, hostel: hostel._id, room_number: '201', floor: 2, capacity: 2 });
    const bed = await Bed.create({ room: room._id, bed_number: 'A' });
    const student = await User.create({
      username: 'st3',
      email: 'st3@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '33333333',
    });
    await StudentProfile.create({ user: student._id, roll_number: '33333333' });

    const req1 = await ExchangeRequest.create({
      student: student._id,
      current_bed: bed._id,
      status: 'OPEN',
    });

    await expect(
      ExchangeRequest.create({
        student: student._id,
        current_bed: bed._id,
        status: 'OPEN',
      })
    ).rejects.toThrow();

    req1.status = 'WITHDRAWN';
    await req1.save();

    await expect(
      ExchangeRequest.create({
        student: student._id,
        current_bed: bed._id,
        status: 'OPEN',
      })
    ).resolves.toBeTruthy();
  });

  test('Approval allows multiple null proposal documents via partial unique index', async () => {
    const hostel = await Hostel.create({ name: 'BH3', code: 'BH3', hostel_category: 'BOYS' });
    const block = await HostelBlock.create({ hostel: hostel._id, name: 'Block A', gender_restriction: 'BOYS' });
    const room = await Room.create({ block: block._id, hostel: hostel._id, room_number: '301', floor: 3, capacity: 2 });
    const bed = await Bed.create({ room: room._id, bed_number: 'A' });
    const student = await User.create({
      username: 'st4',
      email: 'st4@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '44444444',
    });
    const r1 = await ExchangeRequest.create({ student: student._id, current_bed: bed._id, status: 'WITHDRAWN' });
    const r2 = await ExchangeRequest.create({ student: student._id, current_bed: bed._id, status: 'COMPLETED' });

    await expect(Approval.create({ direct_request: r1._id, decision: 'REJECTED' })).resolves.toBeTruthy();
    await expect(Approval.create({ direct_request: r2._id, decision: 'APPROVED' })).resolves.toBeTruthy();
  });

  test('User verifies migrated Django pbkdf2_sha256 hashes cleanly without re-hashing on save', async () => {
    const salt = 'djangotestsalt12';
    const iterations = 10000;
    const digest = crypto.pbkdf2Sync('LegacyPass@123', salt, iterations, 32, 'sha256').toString('base64');
    const djangoHash = `pbkdf2_sha256$${iterations}$${salt}$${digest}`;

    const user = await User.create({
      username: 'LEGACY_SA',
      email: 'legacysa@hostel.edu',
      password: djangoHash,
      role: 'SUPER_ADMIN',
      registration_number: null,
    });

    const fetched = await User.findById(user._id).select('+password');
    expect(fetched.password).toBe(djangoHash);
    expect(await fetched.comparePassword('LegacyPass@123')).toBe(true);
    expect(await fetched.comparePassword('WrongPass@123')).toBe(false);
  });
});
