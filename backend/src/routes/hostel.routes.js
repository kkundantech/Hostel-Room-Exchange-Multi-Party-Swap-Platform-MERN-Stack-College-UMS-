const express = require('express');
const { authenticate, requireRoles } = require('../middleware/auth');
const { ROLES } = require('../constants/roles');
const validate = require('../middleware/validate');
const {
  createHostelSchema,
  updateHostelSchema,
  createBlockSchema,
  createRoomSchema,
  updateRoomSchema,
} = require('../validators/campus.validator');
const hostelCtrl = require('../controllers/hostel.controller');

const router = express.Router();
const ADMIN_ONLY = [authenticate, requireRoles(ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN)];
const WARDEN_OR_ADMIN = [
  authenticate,
  requireRoles(ROLES.WARDEN, ROLES.CHIEF_WARDEN, ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN),
];

// Hostels
router.get('/hostels/check-warden', ...ADMIN_ONLY, hostelCtrl.checkWardenAvailability);
router.get('/hostels', authenticate, hostelCtrl.listHostels);
router.post('/hostels', ...ADMIN_ONLY, validate(createHostelSchema), hostelCtrl.createHostel);
router.get('/hostels/:id', authenticate, hostelCtrl.getHostel);
router.patch('/hostels/:id', ...ADMIN_ONLY, validate(updateHostelSchema), hostelCtrl.updateHostel);
router.put('/hostels/:id', ...ADMIN_ONLY, validate(updateHostelSchema), hostelCtrl.updateHostel);
router.delete('/hostels/:id', ...ADMIN_ONLY, hostelCtrl.deleteHostel);

// Blocks
router.get('/blocks', authenticate, hostelCtrl.listBlocks);
router.post('/blocks', ...ADMIN_ONLY, validate(createBlockSchema), hostelCtrl.createBlock);

// Rooms
router.get('/rooms/check-occupancy', ...ADMIN_ONLY, hostelCtrl.checkRoomOccupancyEndpoint);
router.post('/rooms/reset_inventory', ...ADMIN_ONLY, hostelCtrl.resetRoomInventory);
router.get('/rooms', authenticate, hostelCtrl.listRooms);
router.post('/rooms', ...ADMIN_ONLY, validate(createRoomSchema), hostelCtrl.createRoom);
router.patch('/rooms/:id', ...WARDEN_OR_ADMIN, validate(updateRoomSchema), hostelCtrl.updateRoom);
router.put('/rooms/:id', ...WARDEN_OR_ADMIN, validate(updateRoomSchema), hostelCtrl.updateRoom);
router.delete('/rooms/:id', ...ADMIN_ONLY, hostelCtrl.deleteRoom);

// Beds
router.get('/beds/vacant', ...WARDEN_OR_ADMIN, hostelCtrl.listVacantBeds);
router.get('/beds', authenticate, hostelCtrl.listBeds);

// Allocations
router.get('/allocations/me', authenticate, hostelCtrl.getMyAllocation);
router.get('/allocations/my-allocation', authenticate, hostelCtrl.getMyAllocation);
router.post('/allocations/deallocate', ...ADMIN_ONLY, hostelCtrl.deallocateEndpoint);
router.get('/allocations', authenticate, hostelCtrl.listAllocations);
router.get('/occupancy', authenticate, hostelCtrl.listAllocations);

module.exports = router;
