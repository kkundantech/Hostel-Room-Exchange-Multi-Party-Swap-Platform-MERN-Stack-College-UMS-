const ApiError = require('../utils/apiError');
const PolicyRule = require('../models/PolicyRule');
const PolicyChangeLog = require('../models/PolicyChangeLog');
const RoomAllocation = require('../models/RoomAllocation');
const StudentProfile = require('../models/StudentProfile');
const ExchangeRequest = require('../models/ExchangeRequest');
const { DEFAULT_POLICY_RULES } = require('../constants/policies');
const { REQUEST_STATUSES } = require('../constants/statuses');

async function ensureDefaultPolicies() {
  for (const rule of DEFAULT_POLICY_RULES) {
    await PolicyRule.updateOne(
      { key: rule.key },
      { $setOnInsert: rule },
      { upsert: true }
    );
  }
}

function parseRuleValue(rawValue, valueType, fallback) {
  if (rawValue === undefined || rawValue === null) return fallback;
  if (valueType === 'INT') {
    const parsed = Number.parseInt(rawValue, 10);
    return Number.isNaN(parsed) ? fallback : parsed;
  }
  if (valueType === 'BOOL') {
    if (typeof rawValue === 'boolean') return rawValue;
    return String(rawValue).trim().toLowerCase() === 'true' || String(rawValue).trim() === '1';
  }
  return String(rawValue);
}

async function getPolicyMap() {
  await ensureDefaultPolicies();
  const rules = await PolicyRule.find({ is_active: true });
  const map = new Map();
  for (const r of rules) {
    map.set(r.key, parseRuleValue(r.value, r.value_type, r.value));
  }
  return map;
}

async function getRuleValue(key, fallback) {
  const rule = await PolicyRule.findOne({ key, is_active: true });
  if (!rule) return fallback;
  return parseRuleValue(rule.value, rule.value_type, fallback);
}

function validateValueAgainstType(rawVal, valueType) {
  const str = String(rawVal).trim();
  if (valueType === 'INT') {
    const n = Number(str);
    if (!Number.isInteger(n) || n < 0) {
      throw new ApiError(400, `Policy value '${str}' must be a non-negative integer.`);
    }
    return String(n);
  }
  if (valueType === 'BOOL') {
    const lower = str.toLowerCase();
    if (!['true', 'false', '1', '0'].includes(lower)) {
      throw new ApiError(400, `Policy value '${str}' must be 'true' or 'false'.`);
    }
    return lower === 'true' || lower === '1' ? 'true' : 'false';
  }
  return str;
}

async function evaluateStudentEligibility(userId, overridePolicies = null) {
  const errors = [];
  const warnings = [];

  const profile = await StudentProfile.findOne({ user: userId });
  if (!profile) {
    return {
      eligible: false,
      errors: ['Student profile record not found.'],
      warnings,
      profile: null,
      allocation: null,
    };
  }

  const allocation = await RoomAllocation.findOne({ student: userId, is_active: true }).populate({
    path: 'bed',
    populate: {
      path: 'room',
      populate: [{ path: 'block' }, { path: 'hostel' }],
    },
  });

  if (!allocation || !allocation.bed) {
    return {
      eligible: false,
      errors: ['You do not have an active room allocation eligible for exchange.'],
      warnings,
      profile,
      allocation: null,
    };
  }

  const policyMap = overridePolicies || (await getPolicyMap());
  const requireFee = policyMap.get('REQUIRE_FEE_CLEARANCE') ?? true;
  const blockHold = policyMap.get('BLOCK_DISCIPLINARY_HOLD') ?? true;
  const coolingDays = policyMap.get('EXCHANGE_COOLING_OFF_DAYS') ?? 30;

  if (requireFee && !profile.fee_clearance) {
    errors.push('Hostel/tuition fee clearance is pending. Clear dues to become eligible.');
  }

  if (blockHold && profile.has_disciplinary_hold) {
    errors.push('Active disciplinary hold blocks room exchange participation.');
  }

  if (coolingDays > 0) {
    const referenceDate = profile.last_exchange_at || allocation.allocated_at;
    if (referenceDate) {
      const elapsedDays = (Date.now() - new Date(referenceDate).getTime()) / (1000 * 60 * 60 * 24);
      if (elapsedDays < coolingDays) {
        const remaining = Math.ceil(coolingDays - elapsedDays);
        errors.push(
          `Cooling-off period active (${coolingDays} days required). Please wait ${remaining} more day(s).`
        );
      }
    }
  }

  const room = allocation.bed.room;
  if (room && (!room.is_active || !room.is_available_for_exchange)) {
    errors.push('Your current room is locked or marked under maintenance/ineligible for exchange.');
  }

  return {
    eligible: errors.length === 0,
    errors,
    warnings,
    profile,
    allocation,
  };
}

async function simulatePolicyImpact({ policyKey, proposedValue }) {
  const rule = await PolicyRule.findOne({ key: policyKey });
  const valueType = rule ? rule.value_type : /^\d+$/.test(proposedValue) ? 'INT' : 'BOOL';
  const normalizedVal = validateValueAgainstType(proposedValue, valueType);
  const parsedProposed = parseRuleValue(normalizedVal, valueType, normalizedVal);

  const policyMap = await getPolicyMap();
  policyMap.set(policyKey, parsedProposed);

  const openRequests = await ExchangeRequest.find({
    status: { $in: [REQUEST_STATUSES.OPEN, REQUEST_STATUSES.MATCHED] },
  });

  let wouldPassCount = 0;
  let wouldFailCount = 0;
  const sampleImpacted = [];

  for (const reqDoc of openRequests) {
    const res = await evaluateStudentEligibility(reqDoc.student, policyMap);
    if (res.eligible) {
      wouldPassCount += 1;
    } else {
      wouldFailCount += 1;
      if (sampleImpacted.length < 10) {
        sampleImpacted.push({
          request_id: String(reqDoc._id),
          student_id: String(reqDoc.student),
          reasons: res.errors,
        });
      }
    }
  }

  return {
    policy_key: policyKey,
    current_value: rule ? rule.value : null,
    proposed_value: normalizedVal,
    open_requests_evaluated: openRequests.length,
    eligible_count: wouldPassCount,
    newly_blocked_count: wouldFailCount,
    affected_requests_count: wouldFailCount,
    sample_impacted: sampleImpacted,
    summary: `Evaluating ${policyKey}=${normalizedVal} across ${openRequests.length} active request(s): ${wouldPassCount} remain eligible, ${wouldFailCount} would become ineligible.`,
  };
}

async function getPolicyChangeHistory(ruleId) {
  const logs = await PolicyChangeLog.find({ rule: ruleId })
    .populate('changed_by', 'email first_name last_name')
    .sort({ changed_at: -1 });

  return logs.map((l) => ({
    ...l.toJSON(),
    changed_by_email: l.changed_by?.email || 'system',
    changed_by_name: l.changed_by
      ? `${l.changed_by.first_name || ''} ${l.changed_by.last_name || ''}`.trim() || l.changed_by.email
      : 'System',
  }));
}

module.exports = {
  ensureDefaultPolicies,
  getPolicyMap,
  getRuleValue,
  validateValueAgainstType,
  evaluateStudentEligibility,
  simulatePolicyImpact,
  getPolicyChangeHistory,
};
