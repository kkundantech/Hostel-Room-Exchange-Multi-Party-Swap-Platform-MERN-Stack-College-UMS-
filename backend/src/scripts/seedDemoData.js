const env = require('../config/env');
const { connectDatabase, disconnectDatabase } = require('../config/db');
const User = require('../models/User');
const StudentProfile = require('../models/StudentProfile');
const WardenProfile = require('../models/WardenProfile');
const AuthorizedStudent = require('../models/AuthorizedStudent');
const AuthorizedWarden = require('../models/AuthorizedWarden');
const AuthorizedIdentity = require('../models/AuthorizedIdentity');
const Hostel = require('../models/Hostel');
const HostelBlock = require('../models/HostelBlock');
const Room = require('../models/Room');
const Bed = require('../models/Bed');
const RoomAllocation = require('../models/RoomAllocation');
const { ensureDefaultPolicies } = require('../services/policy.service');
const { ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES, HOSTEL_CATEGORIES, GENDERS } = require('../constants/statuses');

async function seedDemoData() {
  if (env.isProduction && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Demo seeding is disabled in production unless ALLOW_DEMO_SEED=true.');
  }

  await connectDatabase();
  await ensureDefaultPolicies();

  const demoPassword = process.env.DEMO_SEED_PASSWORD || 'Role@123';
  const fortyFiveDaysAgo = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000);

  // 1. Seed 2 Campus Hostels (BH1 Boys Hostel 1 & GH1 Girls Hostel 1) with Block A & B, 10 rooms each (80 beds)
  const hostelDefs = [
    { name: 'Boys Hostel 1', code: 'BH1', category: HOSTEL_CATEGORIES.BOYS },
    { name: 'Girls Hostel 1', code: 'GH1', category: HOSTEL_CATEGORIES.GIRLS },
  ];

  const hostels = {};
  const bedLookup = new Map();

  for (const hDef of hostelDefs) {
    let h = await Hostel.findOne({ code: hDef.code });
    if (!h) {
      h = await Hostel.create({
        name: hDef.name,
        code: hDef.code,
        hostel_category: hDef.category,
        total_floors: 4,
        description: `${hDef.name} institutional residence`,
        is_active: true,
      });
    }
    hostels[hDef.code] = h;

    for (const blockName of ['Block A', 'Block B']) {
      let blk = await HostelBlock.findOne({ hostel: h._id, name: blockName });
      if (!blk) {
        blk = await HostelBlock.create({
          hostel: h._id,
          name: blockName,
          floor_count: 4,
          gender_restriction: hDef.category,
        });
      }

      const startRoom = blockName === 'Block A' ? 101 : 201;
      for (let offset = 0; offset < 10; offset += 1) {
        const rmNum = String(startRoom + offset);
        let rm = await Room.findOne({ block: blk._id, room_number: rmNum });
        if (!rm) {
          rm = await Room.create({
            block: blk._id,
            hostel: h._id,
            room_number: rmNum,
            floor: Math.floor(startRoom / 100),
            room_type: 'DOUBLE',
            capacity: 2,
            is_active: true,
            is_available_for_exchange: true,
          });
        }
        for (const letter of ['A', 'B']) {
          let bed = await Bed.findOne({ room: rm._id, bed_number: letter });
          if (!bed) {
            bed = await Bed.create({ room: rm._id, bed_number: letter, is_active: true });
          }
          bedLookup.set(`${hDef.code}:${rmNum}:${letter}`, bed);
        }
      }
    }
  }

  // 2. Seed Demo Students
  const demoStudents = [
    { reg: '12306501', email: 'student1@hostel.edu', first: 'Arjun', last: 'Verma', gender: GENDERS.MALE, cat: HOSTEL_CATEGORIES.BOYS, dept: 'CSE', hostel: 'BH1', room: '101', bed: 'A' },
    { reg: '12306502', email: 'student2@hostel.edu', first: 'Rahul', last: 'Singh', gender: GENDERS.MALE, cat: HOSTEL_CATEGORIES.BOYS, dept: 'ECE', hostel: 'BH1', room: '101', bed: 'B' },
    { reg: '12306503', email: 'student3@hostel.edu', first: 'Vikram', last: 'Patel', gender: GENDERS.MALE, cat: HOSTEL_CATEGORIES.BOYS, dept: 'ME', hostel: 'BH1', room: '102', bed: 'A' },
    { reg: '12306504', email: 'student4@hostel.edu', first: 'Aditya', last: 'Sharma', gender: GENDERS.MALE, cat: HOSTEL_CATEGORIES.BOYS, dept: 'CSE', hostel: 'BH1', room: '102', bed: 'B' },
    { reg: '12306505', email: 'ananya.g@hostel.edu', first: 'Ananya', last: 'Gupta', gender: GENDERS.FEMALE, cat: HOSTEL_CATEGORIES.GIRLS, dept: 'CSE', hostel: 'GH1', room: '101', bed: 'A' },
    { reg: '12306506', email: 'priya.n@hostel.edu', first: 'Priya', last: 'Nair', gender: GENDERS.FEMALE, cat: HOSTEL_CATEGORIES.GIRLS, dept: 'IT', hostel: 'GH1', room: '101', bed: 'B' },
  ];

  for (const st of demoStudents) {
    let user = await User.findOne({ email: st.email }).select('+password');
    if (!user) {
      user = new User({
        username: st.reg,
        email: st.email,
        first_name: st.first,
        last_name: st.last,
        role: ROLES.STUDENT,
        registration_number: st.reg,
        account_status: ACCOUNT_STATUSES.ACTIVE,
        is_verified_student: true,
        is_active: true,
      });
      user.password = demoPassword;
      await user.save();
    }

    await StudentProfile.updateOne(
      { user: user._id },
      {
        $setOnInsert: {
          user: user._id,
          roll_number: st.reg,
          gender: st.gender,
          hostel_category: st.cat,
          department: st.dept,
          year_of_study: 2,
          fee_clearance: true,
          has_disciplinary_hold: false,
        },
      },
      { upsert: true }
    );

    const bed = bedLookup.get(`${st.hostel}:${st.room}:${st.bed}`);
    if (bed) {
      const hasActive = await RoomAllocation.findOne({ student: user._id, is_active: true });
      if (!hasActive) {
        const bedBusy = await RoomAllocation.findOne({ bed: bed._id, is_active: true });
        if (!bedBusy) {
          await RoomAllocation.create({
            student: user._id,
            bed: bed._id,
            allocated_at: fortyFiveDaysAgo,
            is_active: true,
          });
        }
      }
    }

    await AuthorizedStudent.updateOne(
      { registration_number: st.reg },
      {
        $setOnInsert: {
          registration_number: st.reg,
          email: st.email,
          full_name: `${st.first} ${st.last}`,
          gender: st.gender,
          approved_eligibility: st.cat,
          department: st.dept,
          year_of_study: 2,
          initial_hostel_code: st.hostel,
          initial_room: st.room,
          initial_bed: st.bed,
          authorization_status: 'ACTIVE',
          is_registered: true,
          registered_user: user._id,
        },
      },
      { upsert: true }
    );

    await AuthorizedIdentity.updateOne(
      { institution_id: st.reg },
      {
        $setOnInsert: {
          institution_id: st.reg,
          full_name: `${st.first} ${st.last}`,
          trusted_email: st.email,
          role: ROLES.STUDENT,
          gender: st.gender,
          eligibility_classification: st.cat,
          department: st.dept,
          initial_hostel_code: st.hostel,
          initial_room: st.room,
          initial_bed: st.bed,
          account_status: ACCOUNT_STATUSES.ACTIVE,
          user: user._id,
        },
      },
      { upsert: true }
    );
  }

  // 3. Seed Wardens, Chief Warden, Admin, Dean, Super Admin
  const staffDefs = [
    { id: 'W101', email: 'warden.bh1@hostel.edu', first: 'Rajesh', last: 'Kumar', role: ROLES.WARDEN, hostelCodes: ['BH1'] },
    { id: 'W102', email: 'warden.gh1@hostel.edu', first: 'Sunita', last: 'Sharma', role: ROLES.WARDEN, hostelCodes: ['GH1'] },
    { id: 'CW01', email: 'chief.warden@hostel.edu', first: 'Dr. Arvind', last: 'Mehta', role: ROLES.CHIEF_WARDEN, hostelCodes: ['BH1', 'GH1'] },
    { id: 'ADM01', email: 'admin@hostel.edu', first: 'Hostel', last: 'Admin', role: ROLES.HOSTEL_ADMIN, hostelCodes: [] },
    { id: 'DEAN01', email: 'dean@hostel.edu', first: 'Dean', last: 'Student Affairs', role: ROLES.DEAN, hostelCodes: [] },
    { id: 'SA001', email: 'superadmin@hostel.edu', first: 'Super', last: 'Admin', role: ROLES.SUPER_ADMIN, hostelCodes: [] },
  ];

  for (const s of staffDefs) {
    let user = await User.findOne({ email: s.email }).select('+password');
    if (!user) {
      user = new User({
        username: s.id,
        email: s.email,
        first_name: s.first,
        last_name: s.last,
        role: s.role,
        account_status: ACCOUNT_STATUSES.ACTIVE,
        is_active: true,
        is_staff: [ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN].includes(s.role),
      });
      user.password = demoPassword;
      await user.save();
    }

    const assignedHostels = s.hostelCodes.map((c) => hostels[c]?._id).filter(Boolean);
    if ([ROLES.WARDEN, ROLES.CHIEF_WARDEN].includes(s.role)) {
      await WardenProfile.updateOne(
        { user: user._id },
        {
          $setOnInsert: {
            user: user._id,
            employee_id: s.id,
            assigned_hostels: assignedHostels,
          },
        },
        { upsert: true }
      );
      await AuthorizedWarden.updateOne(
        { warden_id: s.id },
        {
          $setOnInsert: {
            warden_id: s.id,
            email: s.email,
            full_name: `${s.first} ${s.last}`,
            role: s.role,
            assigned_hostels: assignedHostels,
            authorization_status: 'ACTIVE',
            is_registered: true,
            registered_user: user._id,
          },
        },
        { upsert: true }
      );
    }

    await AuthorizedIdentity.updateOne(
      { institution_id: s.id },
      {
        $setOnInsert: {
          institution_id: s.id,
          full_name: `${s.first} ${s.last}`,
          trusted_email: s.email,
          role: s.role,
          assigned_hostel_ids: s.hostelCodes,
          account_status: ACCOUNT_STATUSES.ACTIVE,
          user: user._id,
        },
      },
      { upsert: true }
    );
  }

  console.log('Seeded demo campus infrastructure (BH1/GH1, 80 beds), policies, students, wardens, and admins.');
  await disconnectDatabase();
}

if (require.main === module) {
  seedDemoData().catch((err) => {
    console.error('Demo seed failed:', err.message);
    process.exit(1);
  });
}

module.exports = seedDemoData;
