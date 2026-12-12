/**
 * Structured HTTP error carrying DRF-compatible detail & per-field validation messages.
 */
class ApiError extends Error {
  constructor(statusCode, detail, fieldErrors = null, code = null) {
    super(detail || 'Request failed');
    this.statusCode = statusCode;
    this.detail = detail || 'Request failed';
    this.fieldErrors = fieldErrors || null;
    this.code = code || null;
    this.isOperational = true;
  }
}

module.exports = ApiError;
