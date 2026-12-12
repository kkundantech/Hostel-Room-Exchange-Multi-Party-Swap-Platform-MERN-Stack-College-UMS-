const asyncHandler = require('../utils/asyncHandler');
const { toCsvString } = require('../utils/csv');
const ExchangeRequest = require('../models/ExchangeRequest');
const ExchangeProposal = require('../models/ExchangeProposal');
const TransferRecord = require('../models/TransferRecord');
const Approval = require('../models/Approval');
const Hostel = require('../models/Hostel');
const Room = require('../models/Room');
const Bed = require('../models/Bed');
const RoomAllocation = require('../models/RoomAllocation');
const { REQUEST_STATUSES, PROPOSAL_STATUSES } = require('../constants/statuses');

async function computeCampusAnalytics() {
  const [
    totalRequests,
    openRequests,
    matchedRequests,
    completedRequests,
    proposals,
    totalTransfers,
    hostels,
    rooms,
    beds,
    activeAllocs,
  ] = await Promise.all([
    ExchangeRequest.countDocuments(),
    ExchangeRequest.countDocuments({ status: REQUEST_STATUSES.OPEN }),
    ExchangeRequest.countDocuments({ status: REQUEST_STATUSES.MATCHED }),
    ExchangeRequest.countDocuments({ status: REQUEST_STATUSES.COMPLETED }),
    ExchangeProposal.find({}).select('cycle_length status'),
    TransferRecord.countDocuments(),
    Hostel.find({}).sort({ code: 1 }),
    Room.find({}),
    Bed.find({ is_active: true }),
    RoomAllocation.find({ is_active: true }),
  ]);

  const approvedCount = proposals.filter((p) => p.status === PROPOSAL_STATUSES.APPROVED).length;
  const rejectedCount = proposals.filter((p) =>
    [PROPOSAL_STATUSES.REJECTED, PROPOSAL_STATUSES.DECLINED].includes(p.status)
  ).length;
  const pendingCount = proposals.filter((p) =>
    [PROPOSAL_STATUSES.PENDING_ACCEPTANCE, PROPOSAL_STATUSES.PENDING_APPROVAL].includes(p.status)
  ).length;

  const lengthCounts = new Map([
    [2, 0],
    [3, 0],
    [4, 0],
    [5, 0],
  ]);
  for (const p of proposals) {
    lengthCounts.set(p.cycle_length, (lengthCounts.get(p.cycle_length) || 0) + 1);
  }
  const by_cycle_length = [2, 3, 4, 5].map((len) => ({
    length: len,
    cycle_length: len,
    count: lengthCounts.get(len) || 0,
  }));

  const activeBedSet = new Set(activeAllocs.map((a) => String(a.bed)));
  const hostel_stats = hostels.map((h) => {
    const hRoomIds = new Set(
      rooms.filter((r) => String(r.hostel) === String(h._id)).map((r) => String(r._id))
    );
    const hBeds = beds.filter((b) => hRoomIds.has(String(b.room)));
    const occupied = hBeds.filter((b) => activeBedSet.has(String(b._id))).length;
    const vacant = Math.max(0, hBeds.length - occupied);
    const occupancyRate = hBeds.length > 0 ? Math.round((occupied / hBeds.length) * 100) : 0;
    return {
      id: String(h._id),
      hostel_id: String(h._id),
      name: h.name,
      hostel_name: h.name,
      code: h.code,
      hostel_code: h.code,
      category: h.hostel_category,
      total_beds: hBeds.length,
      occupied,
      occupied_beds: occupied,
      vacant,
      vacant_beds: vacant,
      occupancy_rate: occupancyRate,
    };
  });

  const totalBeds = beds.length;
  const occupiedBeds = activeAllocs.length;
  const campusOccupancyRate = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;
  const pendingAcceptanceCount = proposals.filter((p) => p.status === PROPOSAL_STATUSES.PENDING_ACCEPTANCE).length;
  const pendingApprovalCount = proposals.filter((p) => p.status === PROPOSAL_STATUSES.PENDING_APPROVAL).length;

  return {
    overview: {
      total_requests: totalRequests,
      open_requests: openRequests,
      matched_requests: matchedRequests,
      completed_requests: completedRequests,
      total_proposals: proposals.length,
      pending_proposals: pendingCount,
      approved_proposals: approvedCount,
      rejected_proposals: rejectedCount,
      total_transfers: totalTransfers,
      total_hostels: hostels.length,
      total_rooms: rooms.length,
      total_beds: totalBeds,
      occupied_beds: occupiedBeds,
      vacant_beds: Math.max(0, totalBeds - occupiedBeds),
      campus_occupancy_rate: campusOccupancyRate,
      occupancy_rate: campusOccupancyRate,
    },
    exchange_requests: {
      total: totalRequests,
      open: openRequests,
      matched: matchedRequests,
      completed: completedRequests,
    },
    proposals: {
      total: proposals.length,
      pending_acceptance: pendingAcceptanceCount,
      pending_approval: pendingApprovalCount,
      completed: approvedCount,
      rejected: rejectedCount,
    },
    // Top-level aliases expected directly by DeanDashboard.jsx & AnalyticsPage.jsx
    total_requests: totalRequests,
    open_requests: openRequests,
    approved_count: approvedCount,
    rejected_count: rejectedCount,
    total_transfers: totalTransfers,
    campus_occupancy_rate: campusOccupancyRate,
    by_cycle_length,
    hostel_stats,
  };
}

const getAnalytics = asyncHandler(async (_req, res) => {
  const data = await computeCampusAnalytics();
  return res.status(200).json(data);
});

const getMonthlyTrend = asyncHandler(async (_req, res) => {
  const now = new Date();
  const months = [];
  for (let i = 5; i >= 0; i -= 1) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    const label = start.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    // eslint-disable-next-line no-await-in-loop
    const [reqCount, transferCount, approvalCount] = await Promise.all([
      ExchangeRequest.countDocuments({ created_at: { $gte: start, $lt: end } }),
      TransferRecord.countDocuments({ transferred_at: { $gte: start, $lt: end } }),
      Approval.countDocuments({ decided_at: { $gte: start, $lt: end }, decision: 'APPROVED' }),
    ]);
    months.push({
      month: label,
      requests: reqCount,
      transfers: transferCount,
      approved: approvalCount,
    });
  }
  return res.status(200).json({ trend: months });
});

const generateReport = asyncHandler(async (req, res) => {
  const analytics = await computeCampusAnalytics();
  const summary = {
    total_requests: analytics.total_requests,
    open_requests: analytics.open_requests,
    approved_swaps: analytics.approved_count,
    rejected_swaps: analytics.rejected_count,
    total_transfers: analytics.total_transfers,
    campus_occupancy_rate: analytics.campus_occupancy_rate,
    total_beds: analytics.overview.total_beds,
    occupied_beds: analytics.overview.occupied_beds,
  };

  return res.status(200).json({
    generated_at: new Date().toISOString(),
    filters: req.body || req.query || {},
    summary,
    // Compatibility alias read by AdminReportsPage.jsx
    summary_metrics: summary,
    hostel_stats: analytics.hostel_stats,
    by_cycle_length: analytics.by_cycle_length,
  });
});

const exportReportCsv = asyncHandler(async (_req, res) => {
  const analytics = await computeCampusAnalytics();
  const headers = ['Hostel Code', 'Hostel Name', 'Category', 'Total Beds', 'Occupied Beds', 'Vacant Beds', 'Occupancy Rate (%)'];
  const rows = analytics.hostel_stats.map((h) => [
    h.code,
    h.name,
    h.category,
    h.total_beds,
    h.occupied,
    h.vacant,
    h.total_beds > 0 ? Math.round((h.occupied / h.total_beds) * 100) : 0,
  ]);
  const csv = toCsvString(headers, rows);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="hostelswap_executive_report.csv"');
  return res.status(200).send(csv);
});

module.exports = {
  getAnalytics,
  getMonthlyTrend,
  generateReport,
  exportReportCsv,
};
