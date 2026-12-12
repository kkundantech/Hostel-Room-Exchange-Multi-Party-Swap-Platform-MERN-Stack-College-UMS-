const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/apiError');
const {
  getIntegrationsStatus,
  syncP03,
  triggerErpDataSync,
  dispatchDiagnosticEmail,
  getLogs,
} = require('../services/integration.service');

const status = asyncHandler(async (_req, res) => {
  return res.status(200).json(await getIntegrationsStatus());
});

const p03Sync = asyncHandler(async (req, res) => {
  return res.status(200).json(await syncP03({ actor: req.userDoc, req }));
});

const erpSync = asyncHandler(async (req, res) => {
  const source = req.body?.source || 'all';
  return res.status(200).json(await triggerErpDataSync({ source, actor: req.userDoc, req }));
});

const emailTest = asyncHandler(async (req, res) => {
  const recipient = req.body?.recipient;
  if (!recipient || !String(recipient).includes('@')) {
    throw new ApiError(400, 'Valid recipient email is required.');
  }
  return res.status(200).json(
    await dispatchDiagnosticEmail({
      recipient,
      template_type: req.body?.template_type || 'OTP_VERIFICATION',
    })
  );
});

const logs = asyncHandler(async (_req, res) => {
  return res.status(200).json({ results: getLogs() });
});

module.exports = {
  status,
  p03Sync,
  erpSync,
  emailTest,
  logs,
};
