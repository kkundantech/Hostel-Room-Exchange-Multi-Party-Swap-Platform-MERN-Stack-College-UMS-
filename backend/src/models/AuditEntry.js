const mongoose = require('mongoose');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const auditEntrySchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    actor_email: { type: String, default: '' },
    action: { type: String, required: true, index: true },
    target_type: { type: String, default: '', index: true },
    target_id: { type: String, default: '' },
    description: { type: String, default: '' },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    ip_address: { type: String, default: null },
    user_agent: { type: String, default: '' },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: false },
  }
);

auditEntrySchema.index({ created_at: -1 });
auditEntrySchema.index({ target_type: 1, target_id: 1 });
auditEntrySchema.plugin(toJsonPlugin);

module.exports = mongoose.model('AuditEntry', auditEntrySchema);
