const express = require('express');
const { authenticate, requireRoles } = require('../middleware/auth');
const { ROLES, EXECUTIVE_AND_ADMIN_ROLES, ADMIN_AND_WARDEN_ROLES } = require('../constants/roles');
const transferCtrl = require('../controllers/transfer.controller');
const auditCtrl = require('../controllers/audit.controller');
const notifCtrl = require('../controllers/notification.controller');
const analyticsCtrl = require('../controllers/analytics.controller');
const integrationCtrl = require('../controllers/integration.controller');

const router = express.Router();

const ADMIN_ONLY = [authenticate, requireRoles(ROLES.HOSTEL_ADMIN, ROLES.SUPER_ADMIN)];
const EXEC_OR_ADMIN = [authenticate, requireRoles(...EXECUTIVE_AND_ADMIN_ROLES)];
const ADMIN_OR_WARDEN = [authenticate, requireRoles(...ADMIN_AND_WARDEN_ROLES)];

// Transfers, PDF Letters & CSV Export
router.get('/transfers/export-csv', ...ADMIN_OR_WARDEN, transferCtrl.exportTransfersCsv);
router.get('/transfers/:id/letter', authenticate, transferCtrl.downloadTransferLetter);
router.get('/transfers', authenticate, transferCtrl.listTransfers);

// Notifications
router.get('/notifications/unread-count', authenticate, notifCtrl.getUnreadCount);
router.post('/notifications/read-all', authenticate, notifCtrl.markAllAsRead);
router.get('/notifications', authenticate, notifCtrl.listNotifications);
router.post('/notifications/:id/read', authenticate, notifCtrl.markAsRead);

// Audit Trails
router.get('/audit-logs', ...EXEC_OR_ADMIN, auditCtrl.listAuditLogs);
router.get('/admin/audit-logs', ...EXEC_OR_ADMIN, auditCtrl.listAuditLogs);

// Analytics & Reports
router.get('/admin/analytics/trend', ...ADMIN_OR_WARDEN, analyticsCtrl.getMonthlyTrend);
router.get('/admin/analytics', ...ADMIN_OR_WARDEN, analyticsCtrl.getAnalytics);
router.get('/admin/reports/export-csv', ...ADMIN_OR_WARDEN, analyticsCtrl.exportReportCsv);
router.post('/admin/reports/export-csv', ...ADMIN_OR_WARDEN, analyticsCtrl.exportReportCsv);
router.get('/admin/reports', ...ADMIN_OR_WARDEN, analyticsCtrl.generateReport);
router.post('/admin/reports', ...ADMIN_OR_WARDEN, analyticsCtrl.generateReport);

// Institutional Integrations (P03, ERP, Email Diagnostics)
router.get('/admin/integrations/status', ...ADMIN_ONLY, integrationCtrl.status);
router.get('/admin/integrations/logs', ...ADMIN_ONLY, integrationCtrl.logs);
router.post('/admin/integrations/p03/sync', ...ADMIN_ONLY, integrationCtrl.p03Sync);
router.post('/admin/integrations/email/test', ...ADMIN_ONLY, integrationCtrl.emailTest);
router.post('/admin/integrations/sync/trigger', ...ADMIN_ONLY, integrationCtrl.erpSync);

module.exports = router;
