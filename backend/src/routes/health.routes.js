const express = require('express');
const mongoose = require('mongoose');

const router = express.Router();

function healthHandler(req, res) {
  const readyState = mongoose.connection.readyState;
  const dbStatus = readyState === 1 ? 'connected' : readyState === 2 ? 'connecting' : 'disconnected';
  const httpStatus = readyState === 1 ? 200 : 503;

  return res.status(httpStatus).json({
    status: readyState === 1 ? 'ok' : 'degraded',
    service: 'HostelSwap MERN API',
    runtime: 'nodejs',
    database: dbStatus,
    timestamp: new Date().toISOString(),
  });
}

router.get('/api/health', healthHandler);
router.get('/api/v1/health', healthHandler);
router.get('/healthz', healthHandler);

module.exports = router;
