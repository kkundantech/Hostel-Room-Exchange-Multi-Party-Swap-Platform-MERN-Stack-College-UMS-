const mongoose = require('mongoose');
const toJsonPlugin = require('./plugins/toJsonPlugin');

const bedSchema = new mongoose.Schema(
  {
    room: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
      required: true,
    },
    bed_number: { type: String, trim: true, uppercase: true, required: true },
    is_active: { type: Boolean, default: true, index: true },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
);

bedSchema.index({ room: 1, bed_number: 1 }, { unique: true });
bedSchema.plugin(toJsonPlugin);

module.exports = mongoose.model('Bed', bedSchema);
