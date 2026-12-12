/**
 * Shared Mongoose plugin exposing string `id`, removing internal `_id`/`__v`,
 * and stripping secret hash fields from JSON responses.
 */
function toJsonPlugin(schema, options = {}) {
  const hiddenFields = new Set(['_id', '__v', 'password', 'otp_hash', 'code_hash', ...(options.hide || [])]);

  schema.virtual('id').get(function getId() {
    return this._id ? this._id.toString() : undefined;
  });

  const transform = (_doc, ret) => {
    if (ret._id !== undefined) {
      ret.id = String(ret._id);
    }
    for (const field of hiddenFields) {
      delete ret[field];
    }
    return ret;
  };

  schema.set('toJSON', {
    virtuals: true,
    versionKey: false,
    transform,
  });

  schema.set('toObject', {
    virtuals: true,
    versionKey: false,
    transform,
  });
}

module.exports = toJsonPlugin;
