const express = require('express');
const authRoutes = require('./auth.routes');
const activationRoutes = require('./activation.routes');
const adminRosterRoutes = require('./adminRoster.routes');
const superAdminRoutes = require('./superAdmin.routes');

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

module.exports = router;
