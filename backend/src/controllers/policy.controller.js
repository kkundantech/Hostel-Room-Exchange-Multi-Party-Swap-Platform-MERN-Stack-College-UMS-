const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { paginateArray } = require('../utils/pagination');
const PolicyRule = require('../models/PolicyRule');
const PolicyChangeLog = require('../models/PolicyChangeLog');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const {
  ensureDefaultPolicies,
  validateValueAgainstType,
  simulatePolicyImpact,
  getPolicyChangeHistory,
} = require('../services/policy.service');
const { logAudit } = require('../services/audit.service');

const listPolicies = asyncHandler(async (req, res) => {
  await ensureDefaultPolicies();
  const policies = await PolicyRule.find({}).sort({ key: 1 });
  return res.status(200).json(paginateArray(policies.map((p) => p.toJSON()), req));
});

const getPolicy = asyncHandler(async (req, res) => {
  const rule = await PolicyRule.findById(req.params.id);
  if (!rule) throw new ApiError(404, 'Policy rule not found.');
  return res.status(200).json(rule.toJSON());
});

const createPolicy = asyncHandler(async (req, res) => {
  const data = req.body;
  const dup = await PolicyRule.findOne({ key: data.key });
  if (dup) throw new ApiError(400, `Policy rule '${data.key}' already exists.`);
  const normalizedVal = validateValueAgainstType(data.value, data.value_type);
  const rule = await PolicyRule.create({
    ...data,
    value: normalizedVal,
    updated_by: req.userDoc._id,
  });
  await PolicyChangeLog.create({
    rule: rule._id,
    old_value: '',
    new_value: normalizedVal,
    changed_by: req.userDoc._id,
    reason: 'Initial policy creation',
  });
  return res.status(201).json(rule.toJSON());
});

const updatePolicy = asyncHandler(async (req, res) => {
  const rule = await PolicyRule.findById(req.params.id);
  if (!rule) throw new ApiError(404, 'Policy rule not found.');

  const reason = (req.body.change_reason || req.body.reason || '').trim();
  if (!reason) {
    throw new ApiError(400, 'A change_reason is mandatory when updating a platform policy rule.', {
      change_reason: ['A change_reason is required.'],
    });
  }

  const oldValue = rule.value;
  const nextVal = validateValueAgainstType(req.body.value, rule.value_type);
  rule.value = nextVal;
  if (req.body.description !== undefined) rule.description = req.body.description;
  if (req.body.is_active !== undefined) rule.is_active = req.body.is_active;
  rule.updated_by = req.userDoc._id;
  await rule.save();

  await PolicyChangeLog.create({
    rule: rule._id,
    old_value: oldValue,
    new_value: nextVal,
    changed_by: req.userDoc._id,
    reason,
  });

  await logAudit({
    actor: req.userDoc,
    action: AUDIT_ACTIONS.POLICY_UPDATED,
    targetType: 'PolicyRule',
    targetId: rule._id,
    description: `Updated policy ${rule.key} from '${oldValue}' to '${nextVal}' (${reason})`,
    metadata: { key: rule.key, old_value: oldValue, new_value: nextVal, reason },
    req,
  });

  return res.status(200).json(rule.toJSON());
});

const getHistory = asyncHandler(async (req, res) => {
  const rule = await PolicyRule.findById(req.params.id);
  if (!rule) throw new ApiError(404, 'Policy rule not found.');
  const history = await getPolicyChangeHistory(rule._id);
  return res.status(200).json({ policy_key: rule.key, history });
});

const simulatePolicy = asyncHandler(async (req, res) => {
  const result = await simulatePolicyImpact({
    policyKey: req.body.policy_key,
    proposedValue: req.body.proposed_value,
  });
  return res.status(200).json(result);
});

module.exports = {
  listPolicies,
  getPolicy,
  createPolicy,
  updatePolicy,
  getHistory,
  simulatePolicy,
};
