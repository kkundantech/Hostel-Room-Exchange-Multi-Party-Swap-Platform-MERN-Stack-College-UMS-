const ExchangeRequest = require('../models/ExchangeRequest');
const ExchangeProposal = require('../models/ExchangeProposal');
const RoomAllocation = require('../models/RoomAllocation');
const Bed = require('../models/Bed');
const { REQUEST_STATUSES, PROPOSAL_STATUSES } = require('../constants/statuses');
const { AUDIT_ACTIONS, NOTIFICATION_TYPES } = require('../constants/auditActions');
const { getPolicyMap, evaluateStudentEligibility } = require('./policy.service');
const { serializeProposal } = require('./proposal.service');
const { notifyUsers } = require('./notification.service');
const { logAudit } = require('./audit.service');

function buildBedLabel(bed) {
  const hCode = bed?.room?.hostel?.code || 'H';
  const bName = bed?.room?.block?.name || 'Block A';
  const rNum = bed?.room?.room_number || '';
  return `${hCode}/${bName}/${rNum}/${bed?.bed_number || ''}`;
}

async function loadEligibleGraphNodes(policyMap) {
  const now = new Date();
  const openRequests = await ExchangeRequest.find({
    status: REQUEST_STATUSES.OPEN,
    $or: [{ expires_at: { $gt: now } }, { expires_at: null }],
  }).sort({ _id: 1 });

  const nodes = [];
  for (const reqDoc of openRequests) {
    const elig = await evaluateStudentEligibility(reqDoc.student, policyMap);
    if (!elig.eligible || !elig.allocation?.bed) continue;

    const bed = elig.allocation.bed;
    const room = bed.room;
    const hostel = room?.hostel;
    if (!room || !hostel || !hostel.is_active || !room.is_active) continue;

    nodes.push({
      request: reqDoc,
      requestId: String(reqDoc._id),
      studentId: String(reqDoc.student),
      profile: elig.profile,
      bed,
      bedId: String(bed._id),
      bedLabel: buildBedLabel(bed),
      room,
      hostel,
      hostelId: String(hostel._id),
      category: hostel.hostel_category,
    });
  }

  const enforceGender = policyMap.get('ENFORCE_GENDER_RESTRICTION') ?? true;
  const allowCrossHostel = policyMap.get('ALLOW_CROSS_HOSTEL_SWAP') ?? true;

  const adj = new Map();
  for (const u of nodes) {
    const edges = [];
    for (const v of nodes) {
      if (u.requestId === v.requestId) continue;
      if (u.studentId === v.studentId) continue;

      if (enforceGender && u.category !== v.category) {
        continue;
      }

      if (!allowCrossHostel && u.hostelId !== v.hostelId) {
        continue;
      }

      const pref = u.request;
      if (pref.preferred_bed && String(pref.preferred_bed) !== v.bedId) {
        continue;
      }
      if (pref.preferred_hostel && String(pref.preferred_hostel) !== v.hostelId) {
        continue;
      }
      if (pref.preferred_room_type && pref.preferred_room_type !== v.room.room_type) {
        continue;
      }

      edges.push(v);
    }
    adj.set(u.requestId, edges);
  }

  return { nodes, adj };
}

function detectDirectedCycles(nodes, adj, maxLength) {
  const cycles = [];
  const seenSignatures = new Set();

  for (const startNode of nodes) {
    const startId = startNode.requestId;
    const path = [startNode];
    const visited = new Set([startId]);

    function dfs(current) {
      const neighbors = adj.get(current.requestId) || [];
      for (const nxt of neighbors) {
        if (nxt.requestId === startId) {
          if (path.length >= 2) {
            const sig = [...path.map((n) => n.requestId)].sort().join('|');
            if (!seenSignatures.has(sig)) {
              seenSignatures.add(sig);
              cycles.push([...path]);
            }
          }
          continue;
        }

        // Canonical guard: startId must be lexicographically smallest requestId in cycle
        if (nxt.requestId <= startId) continue;
        if (visited.has(nxt.requestId)) continue;
        if (path.length >= maxLength) continue;

        visited.add(nxt.requestId);
        path.push(nxt);
        dfs(nxt);
        path.pop();
        visited.delete(nxt.requestId);
      }
    }

    dfs(startNode);
  }

  // Prefer cycles cleanly (larger or deterministic order, then break ties)
  cycles.sort((a, b) => b.length - a.length || a[0].requestId.localeCompare(b[0].requestId));
  return cycles;
}

async function previewMatching({ maxCycleLength = 5 } = {}) {
  const policyMap = await getPolicyMap();
  const policyMax = policyMap.get('MAX_CYCLE_LENGTH') ?? 5;
  const boundedMax = Math.min(Math.max(2, Number(maxCycleLength) || policyMax), policyMax);

  const { nodes, adj } = await loadEligibleGraphNodes(policyMap);
  const rawCycles = detectDirectedCycles(nodes, adj, boundedMax);

  const previewCycles = rawCycles.map((cycle) => ({
    cycle_length: cycle.length,
    cycle_signature: [...cycle.map((n) => n.requestId)].sort().join('|'),
    participants: cycle.map((node, idx) => {
      const nextNode = cycle[(idx + 1) % cycle.length];
      return {
        step_order: idx,
        student_id: node.studentId,
        request_id: node.requestId,
        current_bed_id: node.bedId,
        current_bed_label: node.bedLabel,
        proposed_bed_id: nextNode.bedId,
        proposed_bed_label: nextNode.bedLabel,
      };
    }),
  }));

  return {
    open_requests_count: nodes.length,
    max_cycle_length: boundedMax,
    cycles_found: previewCycles.length,
    cycles: previewCycles,
  };
}

async function runMatching({ maxCycleLength = 5, actor = null, req = null } = {}) {
  const policyMap = await getPolicyMap();
  const policyMax = policyMap.get('MAX_CYCLE_LENGTH') ?? 5;
  const expiryHours = policyMap.get('PROPOSAL_EXPIRY_HOURS') ?? 48;
  const boundedMax = Math.min(Math.max(2, Number(maxCycleLength) || policyMax), policyMax);

  const { nodes, adj } = await loadEligibleGraphNodes(policyMap);
  const candidateCycles = detectDirectedCycles(nodes, adj, boundedMax);

  const matchedRequestIds = new Set();
  const createdProposals = [];
  const expiresAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);

  for (const cycle of candidateCycles) {
    // Disjoint cycle invariant: each request enters at most one active proposal
    if (cycle.some((node) => matchedRequestIds.has(node.requestId))) {
      continue;
    }

    const cycleSignature = [...cycle.map((n) => n.requestId)].sort().join('|');
    const existingActive = await ExchangeProposal.findOne({
      cycle_signature: cycleSignature,
      status: { $in: [PROPOSAL_STATUSES.PENDING_ACCEPTANCE, PROPOSAL_STATUSES.PENDING_APPROVAL] },
    });
    if (existingActive) continue;

    // Atomically mark participating requests MATCHED
    const reqIds = cycle.map((n) => n.request._id);
    const updatedRes = await ExchangeRequest.updateMany(
      { _id: { $in: reqIds }, status: REQUEST_STATUSES.OPEN },
      { $set: { status: REQUEST_STATUSES.MATCHED } }
    );
    if (updatedRes.modifiedCount !== cycle.length) {
      // Partial race -> rollback modified requests in this cycle and skip
      await ExchangeRequest.updateMany(
        { _id: { $in: reqIds }, status: REQUEST_STATUSES.MATCHED },
        { $set: { status: REQUEST_STATUSES.OPEN } }
      );
      continue;
    }

    const participants = cycle.map((node, idx) => {
      const targetNode = cycle[(idx + 1) % cycle.length];
      return {
        step_order: idx,
        student: node.studentId,
        exchange_request: node.requestId,
        current_bed: node.bedId,
        proposed_bed: targetNode.bedId,
        current_bed_label: node.bedLabel,
        proposed_bed_label: targetNode.bedLabel,
        accepted: false,
        declined: false,
      };
    });

    const proposal = await ExchangeProposal.create({
      cycle_length: cycle.length,
      cycle_signature: cycleSignature,
      status: PROPOSAL_STATUSES.PENDING_ACCEPTANCE,
      expires_at: expiresAt,
      participants,
    });

    cycle.forEach((n) => matchedRequestIds.add(n.requestId));
    createdProposals.push(proposal);

    await notifyUsers(
      cycle.map((n) => n.studentId),
      {
        notificationType: NOTIFICATION_TYPES.PROPOSAL_CREATED,
        title: `${cycle.length}-Party Swap Cycle Matched`,
        message: `A ${cycle.length}-way exchange proposal (${proposal.reference_code}) matched your room request. Review and accept before expiry.`,
        relatedProposalId: proposal._id,
      }
    );
  }

  await logAudit({
    actor,
    action: AUDIT_ACTIONS.MATCHING_EXECUTED,
    targetType: 'MatchingEngine',
    description: `Executed DFS cycle detection (max k=${boundedMax}): evaluated ${nodes.length} open request(s), created ${createdProposals.length} proposal(s)`,
    metadata: {
      open_requests_count: nodes.length,
      max_cycle_length: boundedMax,
      cycles_found: candidateCycles.length,
      proposals_created: createdProposals.length,
    },
    req,
  });

  const serializedProposals = await Promise.all(createdProposals.map(serializeProposal));

  return {
    status: 'Success',
    cycles_found: createdProposals.length,
    proposals_created: createdProposals.length,
    detail: `Detected ${candidateCycles.length} candidate cycle(s) and materialized ${createdProposals.length} disjoint proposal(s).`,
    metrics: {
      open_requests_count: nodes.length,
      cycles_found: createdProposals.length,
      proposals_created: createdProposals.length,
      max_cycle_length: boundedMax,
    },
    proposals: serializedProposals,
  };
}

module.exports = {
  buildBedLabel,
  previewMatching,
  runMatching,
};
