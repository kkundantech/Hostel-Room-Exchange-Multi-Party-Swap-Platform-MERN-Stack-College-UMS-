const mongoose = require('mongoose');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const policyRuleSchema = new mongoose.Schema(
  {
    key: { type: String, trim: true, uppercase: true, required: true, unique: true },
    value: { type: String, required: true },
    value_type: { type: String, enum: ['INT', 'BOOL', 'STR'], default: 'STR' },
    description: { type: String, default: '' },
    is_active: { type: Boolean, default: true, index: true },
    updated_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

policyRuleSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('PolicyRule', policyRuleSchema);
