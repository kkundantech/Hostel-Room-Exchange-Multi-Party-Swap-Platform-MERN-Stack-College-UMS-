const mongoose = require('mongoose');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const policyChangeLogSchema = new mongoose.Schema(
  {
    rule: { type: mongoose.Schema.Types.ObjectId, ref: 'PolicyRule', required: true, index: true },
    old_value: { type: String, default: '' },
    new_value: { type: String, required: true },
    changed_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reason: { type: String, default: '' },
    changed_at: { type: Date, default: Date.now, index: true },
  },
  {
    timestamps: false,
  }
);

policyChangeLogSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('PolicyChangeLog', policyChangeLogSchema);
