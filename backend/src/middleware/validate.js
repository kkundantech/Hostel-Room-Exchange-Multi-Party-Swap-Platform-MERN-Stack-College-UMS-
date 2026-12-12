const ApiError = require('../utils/apiError');

/**
 * Validate req[source] against a strict Zod schema and format DRF-compatible errors.
 */
function validate(schema, source = 'body') {
  return (req, res, next) => {
    const parsed = schema.safeParse(req[source] || {});
    if (!parsed.success) {
      const fieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.length > 0 ? issue.path.join('.') : 'non_field_errors';
        if (!fieldErrors[key]) {
          fieldErrors[key] = [];
        }
        fieldErrors[key].push(issue.message);
      }
      const firstKey = Object.keys(fieldErrors)[0];
      const detail = firstKey ? fieldErrors[firstKey][0] : 'Validation failed.';
      return next(new ApiError(400, detail, fieldErrors));
    }

    req[source] = parsed.data;
    return next();
  };
}

module.exports = validate;
