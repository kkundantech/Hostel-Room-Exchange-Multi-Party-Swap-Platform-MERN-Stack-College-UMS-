const mongoose = require('mongoose');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const wardenProfileSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    employee_id: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
      unique: true,
    },
    assigned_hostels: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Hostel',
      },
    ],
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

wardenProfileSchema.index({ assigned_hostels: 1 });
wardenProfileSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('WardenProfile', wardenProfileSchema);
