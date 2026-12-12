const express = require('express');
const authRoutes = require('./auth.routes');
const activationRoutes = require('./activation.routes');
const adminRosterRoutes = require('./adminRoster.routes');
const superAdminRoutes = require('./superAdmin.routes');
const hostelRoutes = require('./hostel.routes');
const policyRoutes = require('./policy.routes');
const exchangeRoutes = require('./exchange.routes');
const platformRoutes = require('./platform.routes');

const router = express.Router();

// Auth & Activation aliases mirroring Django config/urls.py
router.use('/auth/activation', activationRoutes);
router.use('/accounts/activation', activationRoutes);
router.use('/activation', activationRoutes);
router.use('/auth', authRoutes);
router.use('/accounts', authRoutes);

// Admin & Super Admin Governance routes
router.use('/admin', adminRosterRoutes);
router.use('/super-admin', superAdminRoutes);

// Policies (+ /admin/policies alias)
router.use('/policies', policyRoutes);
router.use('/admin/policies', policyRoutes);

// Hostels, Blocks, Rooms, Beds, Allocations
router.use('/', hostelRoutes);

// Exchange Requests, Matching, Proposals, Approvals
router.use('/', exchangeRoutes);

// Transfers, Notifications, Audit Logs, Analytics, Reports, Integrations
router.use('/', platformRoutes);

module.exports = router;
