const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { paginateArray } = require('../utils/pagination');
const Hostel = require('../models/Hostel');
const HostelBlock = require('../models/HostelBlock');
const Room = require('../models/Room');
const Bed = require('../models/Bed');
const RoomAllocation = require('../models/RoomAllocation');
const { ROLES } = require('../constants/roles');
const { ROOM_TYPE_DISPLAY } = require('../constants/statuses');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const { checkRoomOccupancy } = require('../services/allocationSync.service');
const { getHostelAssignedWarden } = require('../services/wardenSync.service');
const { logAudit } = require('../services/audit.service');

const BED_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

async function serializeHostelsWithMetrics(hostels, reqUser = null) {
  const hostelIds = hostels.map((h) => h._id);
  const [blocks, rooms, beds, activeAllocs] = await Promise.all([
    HostelBlock.find({ hostel: { $in: hostelIds } }),
    Room.find({ hostel: { $in: hostelIds } }),
    Bed.find({}),
    RoomAllocation.find({ is_active: true }),
  ]);

  const activeBedIds = new Set(activeAllocs.map((a) => String(a.bed)));
  const roomToHostel = new Map();
  for (const r of rooms) {
    roomToHostel.set(String(r._id), String(r.hostel));
  }

  const results = [];
  for (const h of hostels) {
    const hId = String(h._id);
    const hBlocks = blocks.filter((b) => String(b.hostel) === hId);
    const hRooms = rooms.filter((r) => String(r.hostel) === hId);
    const hRoomIds = new Set(hRooms.map((r) => String(r._id)));
    const hBeds = beds.filter((b) => hRoomIds.has(String(b.room)) && b.is_active !== false);
    const occupiedBeds = hBeds.filter((b) => activeBedIds.has(String(b._id))).length;
    const assignedWarden = await getHostelAssignedWarden(h);

    const blockSummaries = hBlocks.map((b) => ({
      id: String(b._id),
      name: b.name,
      floor_count: b.floor_count,
      gender_restriction: b.gender_restriction,
      room_count: hRooms.filter((r) => String(r.block) === String(b._id)).length,
    }));

    results.push({
      ...h.toJSON(),
      blocks: blockSummaries,
      total_rooms: hRooms.length,
      total_beds: hBeds.length,
      occupied_beds: occupiedBeds,
      vacant_beds: Math.max(0, hBeds.length - occupiedBeds),
      assigned_wardens: assignedWarden ? [assignedWarden.name] : [],
      assigned_warden_details: assignedWarden,
    });
  }

  if (reqUser && reqUser.role === ROLES.WARDEN) {
    const scopedIds = new Set((reqUser.assigned_hostels || []).map((x) => x.id));
    if (scopedIds.size > 0) {
      return results.filter((h) => scopedIds.has(h.id));
    }
  }
  return results;
}

const listHostels = asyncHandler(async (req, res) => {
  const hostels = await Hostel.find({}).sort({ code: 1 });
  const enriched = await serializeHostelsWithMetrics(hostels, req.user);
  return res.status(200).json(paginateArray(enriched, req));
});

const getHostel = asyncHandler(async (req, res) => {
  const hostel = await Hostel.findById(req.params.id);
  if (!hostel) throw new ApiError(404, 'Hostel not found.');
  const [enriched] = await serializeHostelsWithMetrics([hostel]);
  return res.status(200).json(enriched);
});

const createHostel = asyncHandler(async (req, res) => {
  const data = req.body;
  const dup = await Hostel.findOne({ $or: [{ code: data.code }, { name: data.name }] });
  if (dup) {
    throw new ApiError(400, `Hostel '${data.name}' (${data.code}) already exists.`);
  }
  const hostel = await Hostel.create(data);
  await HostelBlock.create({
    hostel: hostel._id,
    name: 'Block A',
    floor_count: hostel.total_floors,
    gender_restriction: hostel.hostel_category,
  });

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.HOSTEL_CREATED,
    targetType: 'Hostel',
    targetId: hostel._id,
    description: `Created hostel ${hostel.name} (${hostel.code})`,
    req,
  });

  const [enriched] = await serializeHostelsWithMetrics([hostel]);
  return res.status(201).json(enriched);
});

const updateHostel = asyncHandler(async (req, res) => {
  const hostel = await Hostel.findByIdAndUpdate(req.params.id, { $set: req.body }, { returnDocument: 'after', runValidators: true });
  if (!hostel) throw new ApiError(404, 'Hostel not found.');
  const [enriched] = await serializeHostelsWithMetrics([hostel]);
  return res.status(200).json(enriched);
});

const deleteHostel = asyncHandler(async (req, res) => {
  const hostel = await Hostel.findById(req.params.id);
  if (!hostel) throw new ApiError(404, 'Hostel not found.');
  const rooms = await Room.find({ hostel: hostel._id });
  const roomIds = rooms.map((r) => r._id);
  const beds = await Bed.find({ room: { $in: roomIds } });
  const activeAlloc = await RoomAllocation.findOne({ bed: { $in: beds.map((b) => b._id) }, is_active: true });
  if (activeAlloc) {
    throw new ApiError(400, 'Cannot delete hostel with active student room allocations.');
  }
  await Bed.deleteMany({ room: { $in: roomIds } });
  await Room.deleteMany({ hostel: hostel._id });
  await HostelBlock.deleteMany({ hostel: hostel._id });
  await Hostel.deleteOne({ _id: hostel._id });
  return res.status(204).send();
});

const checkWardenAvailability = asyncHandler(async (req, res) => {
  const { hostel_code, hostel_id } = req.query;
  const hostel = hostel_id
    ? await Hostel.findById(hostel_id).catch(() => null)
    : hostel_code
      ? await Hostel.findOne({ code: String(hostel_code).toUpperCase() })
      : null;

  if (!hostel) {
    return res.status(200).json({ exists: false, assigned: false, assigned_warden_details: null });
  }
  const wardenDetails = await getHostelAssignedWarden(hostel);
  return res.status(200).json({
    exists: true,
    hostel_id: String(hostel._id),
    hostel_code: hostel.code,
    assigned: Boolean(wardenDetails),
    assigned_warden_details: wardenDetails,
  });
});

// ---------- BLOCKS ----------

const listBlocks = asyncHandler(async (req, res) => {
  const blocks = await HostelBlock.find({}).populate('hostel', 'name code hostel_category');
  return res.status(200).json(paginateArray(blocks.map((b) => b.toJSON()), req));
});

const createBlock = asyncHandler(async (req, res) => {
  const block = await HostelBlock.create(req.body);
  return res.status(201).json(block.toJSON());
});

// ---------- ROOMS ----------

async function buildEnrichedRooms(rooms) {
  const roomIds = rooms.map((r) => r._id);
  const beds = await Bed.find({ room: { $in: roomIds } }).sort({ bed_number: 1 });
  const bedIds = beds.map((b) => b._id);
  const activeAllocs = await RoomAllocation.find({ bed: { $in: bedIds }, is_active: true }).populate({
    path: 'student',
    select: 'first_name last_name email registration_number username',
  });

  const allocByBed = new Map();
  for (const alloc of activeAllocs) {
    allocByBed.set(String(alloc.bed), alloc);
  }

  return rooms.map((room) => {
    const rBeds = beds.filter((b) => String(b.room) === String(room._id));
    let occupiedCount = 0;
    const serializedBeds = rBeds.map((b) => {
      const alloc = allocByBed.get(String(b._id));
      let occupant = null;
      if (alloc && alloc.student) {
        occupiedCount += 1;
        const s = alloc.student;
        occupant = {
          id: String(s._id),
          first_name: s.first_name,
          last_name: s.last_name,
          email: s.email,
          username: s.username,
          registration_number: s.registration_number,
          student_profile: { registration_number: s.registration_number, roll_number: s.registration_number },
        };
      }
      return {
        ...b.toJSON(),
        current_occupant: occupant,
      };
    });

    const json = room.toJSON();
    return {
      ...json,
      hostel_id: room.hostel ? String(room.hostel._id || room.hostel) : '',
      hostel_code: room.hostel?.code || '',
      hostel_name: room.hostel?.name || '',
      block_name: room.block?.name || 'Block A',
      room_type_display: ROOM_TYPE_DISPLAY[room.room_type] || `${room.capacity} Seater`,
      occupied_count: occupiedCount,
      beds: serializedBeds,
    };
  });
}

const listRooms = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.user.role === ROLES.WARDEN) {
    const assignedIds = (req.user.assigned_hostels || []).map((h) => h.id);
    if (assignedIds.length === 0) {
      return res.status(200).json(paginateArray([], req));
    }
    filter.hostel = { $in: assignedIds };
  }
  if (req.query.hostel_id) {
    filter.hostel = req.query.hostel_id;
  }

  const rooms = await Room.find(filter)
    .populate('hostel', 'name code hostel_category')
    .populate('block', 'name')
    .sort({ floor: 1, room_number: 1 });

  const enriched = await buildEnrichedRooms(rooms);
  return res.status(200).json(paginateArray(enriched, req));
});

const createRoom = asyncHandler(async (req, res) => {
  const data = req.body;
  let hostel = null;
  let block = null;

  if (data.block) {
    block = await HostelBlock.findById(data.block);
    if (!block) throw new ApiError(404, 'HostelBlock not found.');
    hostel = await Hostel.findById(block.hostel);
  } else {
    const targetHostelId = data.hostel_id || data.hostel;
    hostel = await Hostel.findById(targetHostelId).catch(() => null);
    if (!hostel && targetHostelId) {
      hostel = await Hostel.findOne({ code: String(targetHostelId).toUpperCase() });
    }
    if (!hostel) throw new ApiError(400, 'Valid hostel_id or block is required.');
    block = await HostelBlock.findOne({ hostel: hostel._id });
    if (!block) {
      block = await HostelBlock.create({
        hostel: hostel._id,
        name: 'Block A',
        floor_count: hostel.total_floors,
        gender_restriction: hostel.hostel_category,
      });
    }
  }

  const dup = await Room.findOne({ block: block._id, room_number: data.room_number });
  if (dup) {
    throw new ApiError(400, `Room ${data.room_number} already exists in ${hostel.code}.`, {
      room_number: [`Room ${data.room_number} already exists in ${hostel.code}.`],
    });
  }

  const room = await Room.create({
    block: block._id,
    hostel: hostel._id,
    room_number: data.room_number,
    floor: data.floor ?? 1,
    room_type: data.room_type || 'DOUBLE',
    capacity: data.capacity || 2,
    is_active: data.is_active !== false,
    is_available_for_exchange: data.is_available_for_exchange !== false,
  });

  const bedDocs = [];
  for (let i = 0; i < room.capacity; i += 1) {
    bedDocs.push({ room: room._id, bed_number: BED_LETTERS[i] || `B${i + 1}`, is_active: true });
  }
  await Bed.insertMany(bedDocs);

  await room.populate('hostel', 'name code hostel_category');
  await room.populate('block', 'name');
  const [enriched] = await buildEnrichedRooms([room]);

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.ROOM_CREATED,
    targetType: 'Room',
    targetId: room._id,
    description: `Created room ${hostel.code}-${room.room_number} (capacity ${room.capacity})`,
    req,
  });

  return res.status(201).json(enriched);
});

const updateRoom = asyncHandler(async (req, res) => {
  const room = await Room.findById(req.params.id).populate('hostel', 'name code hostel_category').populate('block', 'name');
  if (!room) throw new ApiError(404, 'Room not found.');

  if (req.user.role === ROLES.WARDEN) {
    const allowed = new Set((req.user.assigned_hostels || []).map((h) => h.id));
    if (!allowed.has(String(room.hostel._id))) {
      throw new ApiError(403, 'You can only manage rooms inside your assigned hostel(s).');
    }
  }

  for (const field of ['is_active', 'is_available_for_exchange', 'floor', 'room_type', 'room_number']) {
    if (req.body[field] !== undefined) {
      room[field] = req.body[field];
    }
  }
  if (req.body.capacity !== undefined && req.body.capacity > room.capacity) {
    for (let i = room.capacity; i < req.body.capacity; i += 1) {
      const letter = BED_LETTERS[i] || `B${i + 1}`;
      await Bed.updateOne(
        { room: room._id, bed_number: letter },
        { $setOnInsert: { room: room._id, bed_number: letter, is_active: true } },
        { upsert: true }
      );
    }
    room.capacity = req.body.capacity;
  }
  await room.save();

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.ROOM_UPDATED,
    targetType: 'Room',
    targetId: room._id,
    description: `Updated room ${room.hostel.code}-${room.room_number}`,
    req,
  });

  const [enriched] = await buildEnrichedRooms([room]);
  return res.status(200).json(enriched);
});

const deleteRoom = asyncHandler(async (req, res) => {
  const room = await Room.findById(req.params.id);
  if (!room) throw new ApiError(404, 'Room not found.');
  const beds = await Bed.find({ room: room._id });
  const active = await RoomAllocation.findOne({ bed: { $in: beds.map((b) => b._id) }, is_active: true });
  if (active) {
    throw new ApiError(400, 'Cannot delete a room that currently has active student occupants.');
  }
  await Bed.deleteMany({ room: room._id });
  await Room.deleteOne({ _id: room._id });
  return res.status(204).send();
});

const checkRoomOccupancyEndpoint = asyncHandler(async (req, res) => {
  const result = await checkRoomOccupancy({
    hostelCode: req.query.hostel_code,
    roomNumber: req.query.room_number,
    bedNumber: req.query.bed_number,
  });
  return res.status(200).json(result);
});

const resetRoomInventory = asyncHandler(async (req, res) => {
  await RoomAllocation.updateMany({ is_active: true }, { $set: { is_active: false, released_at: new Date() } });
  await Bed.deleteMany({});
  await Room.deleteMany({});

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.INVENTORY_RESET,
    targetType: 'Inventory',
    description: 'Administrator reset campus room & bed inventory',
    req,
  });

  return res.status(200).json({ detail: 'All rooms and active allocations cleared.' });
});

// ---------- BEDS & VACANT BEDS ----------

async function formatBedDetail(bedDoc) {
  const room = bedDoc.room;
  const hostel = room?.hostel;
  const block = room?.block;
  const occupancyCount = room
    ? await RoomAllocation.countDocuments({
        bed: { $in: (await Bed.find({ room: room._id }).select('_id')).map((b) => b._id) },
        is_active: true,
      })
    : 0;

  const hCode = hostel?.code || 'H';
  const bName = block?.name || 'Block A';
  const rNum = room?.room_number || '';
  const bNum = bedDoc.bed_number;

  return {
    id: String(bedDoc._id),
    bed_number: bNum,
    is_active: bedDoc.is_active,
    room_id: room ? String(room._id) : null,
    room_number: rNum,
    floor: room?.floor ?? 1,
    capacity: room?.capacity ?? 2,
    current_occupancy: occupancyCount,
    room_type: room?.room_type || 'DOUBLE',
    room_type_display: ROOM_TYPE_DISPLAY[room?.room_type] || `${room?.capacity || 2} Seater`,
    block_name: bName,
    hostel_id: hostel ? String(hostel._id) : null,
    hostel_code: hCode,
    hostel_name: hostel?.name || '',
    hostel_category: hostel?.hostel_category || 'BOYS',
    full_label: `${hCode}/${bName}/${rNum}/${bNum}`,
  };
}

const listBeds = asyncHandler(async (req, res) => {
  const beds = await Bed.find({}).populate({
    path: 'room',
    populate: [{ path: 'hostel' }, { path: 'block' }],
  });
  const formatted = await Promise.all(beds.map(formatBedDetail));
  return res.status(200).json(paginateArray(formatted, req));
});

const listVacantBeds = asyncHandler(async (req, res) => {
  const occupiedBedIds = new Set(
    (await RoomAllocation.find({ is_active: true }).select('bed')).map((a) => String(a.bed))
  );

  let beds = await Bed.find({ is_active: true }).populate({
    path: 'room',
    populate: [{ path: 'hostel' }, { path: 'block' }],
  });

  beds = beds.filter((b) => {
    if (!b.room || !b.room.is_active) return false;
    if (occupiedBedIds.has(String(b._id))) return false;
    if (req.query.hostel_id && String(b.room.hostel?._id) !== String(req.query.hostel_id)) {
      return false;
    }
    if (req.user.role === ROLES.WARDEN) {
      const assignedIds = new Set((req.user.assigned_hostels || []).map((h) => h.id));
      if (!assignedIds.has(String(b.room.hostel?._id))) {
        return false;
      }
    }
    return true;
  });

  const formatted = await Promise.all(beds.map(formatBedDetail));
  return res.status(200).json(paginateArray(formatted, req));
});

// ---------- ALLOCATIONS ----------

async function serializeAllocation(allocDoc) {
  const bedDetail = allocDoc.bed ? await formatBedDetail(allocDoc.bed) : null;
  const student = allocDoc.student;

  return {
    id: String(allocDoc._id),
    is_active: allocDoc.is_active,
    allocated_at: allocDoc.allocated_at,
    released_at: allocDoc.released_at,
    bed: bedDetail,
    bed_id: bedDetail?.id || null,
    bed_label: bedDetail?.full_label || '',
    hostel_name: bedDetail?.hostel_name || '',
    hostel_code: bedDetail?.hostel_code || '',
    block_name: bedDetail?.block_name || '',
    room_number: bedDetail?.room_number || '',
    student: student && typeof student === 'object'
      ? {
          id: String(student._id),
          email: student.email,
          first_name: student.first_name,
          last_name: student.last_name,
          registration_number: student.registration_number,
        }
      : String(allocDoc.student),
  };
}

const getMyAllocation = asyncHandler(async (req, res) => {
  const alloc = await RoomAllocation.findOne({ student: req.user.id, is_active: true })
    .populate('student', 'email first_name last_name registration_number')
    .populate({
      path: 'bed',
      populate: {
        path: 'room',
        populate: [{ path: 'hostel' }, { path: 'block' }],
      },
    });

  if (!alloc) {
    throw new ApiError(404, 'No active room allocation found.');
  }

  return res.status(200).json(await serializeAllocation(alloc));
});

const listAllocations = asyncHandler(async (req, res) => {
  const query = { is_active: true };
  if (req.user.role === ROLES.STUDENT) {
    query.student = req.user.id;
  }

  let allocs = await RoomAllocation.find(query)
    .populate('student', 'email first_name last_name registration_number')
    .populate({
      path: 'bed',
      populate: {
        path: 'room',
        populate: [{ path: 'hostel' }, { path: 'block' }],
      },
    });

  if (req.user.role === ROLES.WARDEN) {
    const allowed = new Set((req.user.assigned_hostels || []).map((h) => h.id));
    allocs = allocs.filter((a) => a.bed?.room?.hostel && allowed.has(String(a.bed.room.hostel._id)));
  }

  const serialized = await Promise.all(allocs.map(serializeAllocation));
  return res.status(200).json(paginateArray(serialized, req));
});

const deallocateEndpoint = asyncHandler(async (req, res) => {
  const { allocation_id, student_id } = req.body || {};
  const query = allocation_id
    ? { _id: allocation_id, is_active: true }
    : student_id
      ? { student: student_id, is_active: true }
      : null;

  if (!query) {
    throw new ApiError(400, 'allocation_id or student_id is required.');
  }

  const alloc = await RoomAllocation.findOne(query);
  if (!alloc) {
    throw new ApiError(404, 'Active allocation not found.');
  }

  alloc.is_active = false;
  alloc.released_at = new Date();
  await alloc.save();

  return res.status(200).json({ detail: 'Allocation deactivated successfully.' });
});

module.exports = {
  listHostels,
  getHostel,
  createHostel,
  updateHostel,
  deleteHostel,
  checkWardenAvailability,
  listBlocks,
  createBlock,
  listRooms,
  createRoom,
  updateRoom,
  deleteRoom,
  checkRoomOccupancyEndpoint,
  resetRoomInventory,
  listBeds,
  listVacantBeds,
  getMyAllocation,
  listAllocations,
  deallocateEndpoint,
};
