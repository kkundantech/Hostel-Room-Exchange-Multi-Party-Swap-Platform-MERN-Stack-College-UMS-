const asyncHandler = require('../utils/asyncHandler');
const { previewMatching, runMatching } = require('../services/matching.service');

const previewMatches = asyncHandler(async (req, res) => {
  const maxLen = req.query.max_cycle_length || 5;
  const result = await previewMatching({ maxCycleLength: maxLen });
  return res.status(200).json(result);
});

const triggerMatchingRun = asyncHandler(async (req, res) => {
  const maxLen = req.body.max_cycle_length || 5;
  const result = await runMatching({
    maxCycleLength: maxLen,
    actor: req.userDoc,
    req,
  });
  return res.status(200).json(result);
});

module.exports = {
  previewMatches,
  triggerMatchingRun,
};
