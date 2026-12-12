const ApiError = require('../utils/apiError');
const Hostel = require('../models/Hostel');
const HostelBlock = require('../models/HostelBlock');
const Room = require('../models/Room');
const Bed = require('../models/Bed');
const RoomAllocation = require('../models/RoomAllocation');
const AuthorizedStudent = require('../models/AuthorizedStudent');
const AuthorizedIdentity = require('../models/AuthorizedIdentity');
const { HOSTEL_CATEGORIES, ROOM_TYPES } = require('../constants/statuses');
const { AUDIT_ACTIONS, NOTIFICATION_TYPES } = require('../constants/auditActions');
const { logAudit } = require('./audit.service');
const { createNotification } = require('./notification.service');

const BED_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function inferFloorFromRoomNumber(roomNumber) {
  const digits = String(roomNumber || '').replace(/\D/g, '');
  if (digits.length >= 3) {
    return Number.parseInt(digits[0], 10) || 1;
  }
  return 1;
}

function resolveCategoryFromEligibility(eligibility, gender = 'MALE') {
  if (eligibility === HOSTEL_CATEGORIES.GIRLS) return HOSTEL_CATEGORIES.GIRLS;
  if (eligibility === HOSTEL_CATEGORIES.BOYS) return HOSTEL_CATEGORIES.BOYS;
  return gender === 'FEMALE' ? HOSTEL_CATEGORIES.GIRLS : HOSTEL_CATEGORIES.BOYS;
}

async function ensureHostelAndRoom({ hostelCode, roomNumber, bedNumber = 'A', category = HOSTEL_CATEGORIES.BOYS }) {
  const code = String(hostelCode || '').trim().toUpperCase();
  const rmNum = String(roomNumber || '').trim();
  const bedNum = String(bedNumber || 'A').trim().toUpperCase();

  if (!code || !rmNum) {
    return null;
  }

  let hostel = await Hostel.findOne({ code });
  if (!hostel) {
    const inferredCategory = code.startsWith('GH') ? HOSTEL_CATEGORIES.GIRLS : category;
    hostel = await Hostel.create({
      name: `${inferredCategory === HOSTEL_CATEGORIES.GIRLS ? 'Girls Hostel' : 'Boys Hostel'} (${code})`,
      code,
      hostel_category: inferredCategory,
      total_floors: 4,
      description: `Auto-provisioned hostel ${code}`,
      is_active: true,
    });
  }

  let block = await HostelBlock.findOne({ hostel: hostel._id, name: 'Block A' });
  if (!block) {
    block = await HostelBlock.findOne({ hostel: hostel._id });
  }
  if (!block) {
    block = await HostelBlock.create({
      hostel: hostel._id,
      name: 'Block A',
      floor_count: hostel.total_floors || 4,
      gender_restriction: hostel.hostel_category,
    });
  }

  let room = await Room.findOne({ block: block._id, room_number: rmNum });
  if (!room) {
    // Also check if room exists in another block of same hostel
    room = await Room.findOne({ hostel: hostel._id, room_number: rmNum });
  }
  if (!room) {
    const floor = Math.min(Math.max(1, inferFloorFromRoomNumber(rmNum)), hostel.total_floors || 10);
    room = await Room.create({
      block: block._id,
      hostel: hostel._id,
      room_number: rmNum,
      floor,
      room_type: ROOM_TYPES.DOUBLE,
      capacity: 2,
      is_active: true,
      is_available_for_exchange: true,
    });
  }

  // Ensure standard beds exist up to capacity + requested bed letter
  const targetCount = Math.max(room.capacity || 2, BED_LETTERS.indexOf(bedNum) + 1);
  for (let i = 0; i < Math.min(targetCount, BED_LETTERS.length); i += 1) {
    const letter = BED_LETTERS[i];
    await Bed.updateOne(
      { room: room._id, bed_number: letter },
      { $setOnInsert: { room: room._id, bed_number: letter, is_active: true } },
      { upsert: true }
    );
  }
  if (targetCount > room.capacity) {
    room.capacity = targetCount;
    await room.save();
  }

  const targetBed = await Bed.findOne({ room: room._id, bed_number: bedNum });
  return { hostel, block, room, bed: targetBed };
}

async function checkRoomOccupancy({ hostelCode, roomNumber, bedNumber = '' }) {
  const code = String(hostelCode || '').trim().toUpperCase();
  const rmNum = String(roomNumber || '').trim();
  const bedNum = String(bedNumber || '').trim().toUpperCase();

  if (!code || !rmNum) {
    return {
      exists: false,
      capacity: 2,
      occupied_count: 0,
      is_full: false,
      available_beds: ['A', 'B'],
      occupants: [],
      target_bed_occupied: false,
      target_bed_warning: '',
    };
  }

  const hostel = await Hostel.findOne({ code });
  const room = hostel ? await Room.findOne({ hostel: hostel._id, room_number: rmNum }) : null;

  const preAuthStudents = await AuthorizedStudent.find({
    initial_hostel_code: code,
    initial_room: rmNum,
    is_registered: false,
    authorization_status: 'ACTIVE',
  });

  if (!hostel || !room) {
    const occupants = [];
    const occupiedBedLetters = new Set();
    for (const pre of preAuthStudents) {
      const bNum = pre.initial_bed || 'A';
      if (!occupiedBedLetters.has(bNum)) {
        occupiedBedLetters.add(bNum);
        occupants.push({
          bed: bNum,
          bed_number: bNum,
          name: pre.full_name || pre.registration_number,
          reg_no: pre.registration_number,
          email: pre.email,
          status: 'PRE_AUTHORIZED',
        });
      }
    }
    const availableBeds = ['A', 'B'].filter((l) => !occupiedBedLetters.has(l));
    let targetBedOccupied = false;
    let targetBedWarning = '';
    if (bedNum && occupiedBedLetters.has(bedNum)) {
      const occupant = occupants.find((o) => o.bed_number === bedNum);
      targetBedOccupied = true;
      targetBedWarning = `Bed ${bedNum} in ${code} Room ${rmNum} is already reserved for ${occupant?.name || 'another student'} (${occupant?.reg_no || 'N/A'}).`;
    }
    return {
      exists: Boolean(room),
      hostel_code: code,
      room_number: rmNum,
      capacity: 2,
      occupied_count: occupants.length,
      is_full: occupants.length >= 2,
      available_beds: availableBeds,
      occupants,
      target_bed_occupied: targetBedOccupied,
      target_bed_warning: targetBedWarning,
    };
  }

  const beds = await Bed.find({ room: room._id }).sort({ bed_number: 1 });
  const bedIds = beds.map((b) => b._id);
  const activeAllocs = await RoomAllocation.find({ bed: { $in: bedIds }, is_active: true })
    .populate('student', 'first_name last_name email registration_number');

  const allocByBedId = new Map();
  for (const alloc of activeAllocs) {
    allocByBedId.set(String(alloc.bed), alloc);
  }

  const occupants = [];
  const occupiedBedLetters = new Set();

  for (const bed of beds) {
    const alloc = allocByBedId.get(String(bed._id));
    if (alloc && alloc.student) {
      occupiedBedLetters.add(bed.bed_number);
      const s = alloc.student;
      occupants.push({
        bed: bed.bed_number,
        bed_number: bed.bed_number,
        name: `${s.first_name || ''} ${s.last_name || ''}`.trim() || s.email,
        reg_no: s.registration_number || '',
        email: s.email,
        status: 'ACTIVE',
      });
    }
  }

  for (const pre of preAuthStudents) {
    const bNum = pre.initial_bed || 'A';
    if (!occupiedBedLetters.has(bNum)) {
      occupiedBedLetters.add(bNum);
      occupants.push({
        bed: bNum,
        bed_number: bNum,
        name: pre.full_name || pre.registration_number,
        reg_no: pre.registration_number,
        email: pre.email,
        status: 'PRE_AUTHORIZED',
      });
    }
  }

  const allBedLetters = beds.map((b) => b.bed_number);
  const availableBeds = allBedLetters.filter((l) => !occupiedBedLetters.has(l));

  let targetBedOccupied = false;
  let targetBedWarning = '';
  if (bedNum && occupiedBedLetters.has(bedNum)) {
    const occupant = occupants.find((o) => o.bed_number === bedNum);
    targetBedOccupied = true;
    targetBedWarning = `Bed ${bedNum} in ${code} Room ${rmNum} is already occupied by ${occupant?.name || 'another student'} (${occupant?.reg_no || 'N/A'}).`;
  }

  const isFull = occupants.length >= (room.capacity || beds.length);
  return {
    exists: true,
    hostel_code: code,
    room_number: rmNum,
    capacity: room.capacity || beds.length,
    occupied_count: occupants.length,
    is_full: isFull,
    available_beds: availableBeds,
    occupants,
    target_bed_occupied: targetBedOccupied,
    target_bed_warning: targetBedWarning,
  };
}

async function assertBedAvailableForStudent({ hostelCode, roomNumber, bedNumber, excludeStudentId = null, excludeRegNo = null }) {
  const code = String(hostelCode || '').trim().toUpperCase();
  const rmNum = String(roomNumber || '').trim();
  const bedNum = String(bedNumber || 'A').trim().toUpperCase();
  if (!code || !rmNum) return;

  const status = await checkRoomOccupancy({ hostelCode: code, roomNumber: rmNum, bedNumber: bedNum });
  if (status.target_bed_occupied) {
    const matchingOccupant = status.occupants.find((o) => o.bed_number === bedNum);
    if (!matchingOccupant || matchingOccupant.reg_no !== String(excludeRegNo || '').toUpperCase()) {
      throw new ApiError(400, status.target_bed_warning || `Bed ${bedNum} in ${code} Room ${rmNum} is already occupied.`);
    }
  }

  const isAlreadyInRoom = excludeRegNo && status.occupants.some((o) => o.reg_no === String(excludeRegNo).toUpperCase());
  if (status.is_full && !isAlreadyInRoom) {
    throw new ApiError(400, `Room ${rmNum} in ${code} is already at full capacity (${status.capacity}/${status.capacity}).`);
  }

  if (excludeStudentId) {
    const hostel = await Hostel.findOne({ code });
    if (hostel) {
      const room = await Room.findOne({ hostel: hostel._id, room_number: rmNum });
      if (room) {
        const bed = await Bed.findOne({ room: room._id, bed_number: bedNum });
        if (bed) {
          const existing = await RoomAllocation.findOne({
            bed: bed._id,
            is_active: true,
            student: { $ne: excludeStudentId },
          }).populate('student', 'first_name last_name registration_number email');
          if (existing) {
            const st = existing.student;
            throw new ApiError(
              400,
              `Bed ${bedNum} in ${code} Room ${rmNum} is occupied by ${st?.first_name || st?.email} (${st?.registration_number || 'N/A'}).`
            );
          }
        }
      }
    }
  }
}

async function syncStudentInitialAllocation({
  user,
  hostelCode,
  roomNumber,
  bedNumber = 'A',
  category = HOSTEL_CATEGORIES.BOYS,
}) {
  const code = String(hostelCode || '').trim().toUpperCase();
  const rmNum = String(roomNumber || '').trim();
  const bedNum = String(bedNumber || 'A').trim().toUpperCase();

  if (!user || !code || !rmNum) return null;

  const provisioned = await ensureHostelAndRoom({
    hostelCode: code,
    roomNumber: rmNum,
    bedNumber: bedNum,
    category,
  });
  if (!provisioned || !provisioned.bed) return null;

  await assertBedAvailableForStudent({
    hostelCode: code,
    roomNumber: rmNum,
    bedNumber: bedNum,
    excludeStudentId: user._id || user.id,
    excludeRegNo: user.registration_number,
  });

  const existingActive = await RoomAllocation.findOne({ student: user._id || user.id, is_active: true });
  if (existingActive) {
    if (String(existingActive.bed) === String(provisioned.bed._id)) {
      return existingActive;
    }
    existingActive.is_active = false;
    existingActive.released_at = new Date();
    await existingActive.save();
  }

  const alloc = await RoomAllocation.create({
    student: user._id || user.id,
    bed: provisioned.bed._id,
    allocated_at: new Date(),
    is_active: true,
  });

  return alloc;
}

async function deallocateStudentRoom({
  studentUser = null,
  authStudent = null,
  authIdentity = null,
  actor = null,
  reason = 'Deallocated by administrator',
  req = null,
}) {
  let releasedAllocation = null;
  if (studentUser) {
    const active = await RoomAllocation.findOne({ student: studentUser._id || studentUser.id, is_active: true });
    if (active) {
      active.is_active = false;
      active.released_at = new Date();
      await active.save();
      releasedAllocation = active;
    }
  }

  if (authStudent) {
    authStudent.initial_hostel_code = '';
    authStudent.initial_room = '';
    authStudent.initial_bed = '';
    await authStudent.save();
  }

  if (authIdentity) {
    authIdentity.initial_hostel_code = '';
    authIdentity.initial_room = '';
    authIdentity.initial_bed = '';
    await authIdentity.save();
  }

  if (studentUser) {
    await createNotification({
      recipientId: studentUser._id || studentUser.id,
      notificationType: NOTIFICATION_TYPES.SYSTEM_ALERT,
      title: 'Room Deallocated',
      message: `Your room allocation has been vacated by Hostel Administration (${reason}).`,
    });
  }

  await logAudit({
    actor,
    action: AUDIT_ACTIONS.ROOM_DEALLOCATED,
    targetType: 'User',
    targetId: studentUser?._id || authStudent?._id || authIdentity?._id || '',
    description: `Deallocated student room (${reason})`,
    metadata: {
      reason,
      released_allocation_id: releasedAllocation ? String(releasedAllocation._id) : null,
    },
    req,
  });

  return { releasedAllocation };
}

module.exports = {
  resolveCategoryFromEligibility,
  ensureHostelAndRoom,
  checkRoomOccupancy,
  assertBedAvailableForStudent,
  syncStudentInitialAllocation,
  deallocateStudentRoom,
};
