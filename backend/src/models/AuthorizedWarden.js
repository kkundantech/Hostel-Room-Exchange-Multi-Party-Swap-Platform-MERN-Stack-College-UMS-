const mongoose = require('mongoose');
const { AUTHORIZATION_STATUSES } = require('../constants/statuses');
const { ROLES } = require('../constants/roles');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const authorizedWardenSchema = new mongoose.Schema(
  {
    warden_id: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
      unique: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      required: true,
      unique: true,
    },
    full_name: { type: String, trim: true, default: '' },
    role: {
      type: String,
      enum: [ROLES.WARDEN, ROLES.CHIEF_WARDEN],
      default: ROLES.WARDEN,
    },
    phone: { type: String, trim: true, default: '' },
    assigned_hostels: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Hostel',
      },
    ],
    authorization_status: {
      type: String,
      enum: Object.values(AUTHORIZATION_STATUSES),
      default: AUTHORIZATION_STATUSES.ACTIVE,
      index: true,
    },
    is_registered: { type: Boolean, default: false, index: true },
    registered_user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    authorized_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

authorizedWardenSchema.index({ assigned_hostels: 1 });
authorizedWardenSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('AuthorizedWarden', authorizedWardenSchema);
