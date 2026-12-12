/**
 * Extract normalized client IP and User-Agent metadata safely for AuditEntry logging.
 */
function extractRequestContext(req) {
  if (!req) {
    return { ip_address: null, user_agent: '' };
  }
  const forwarded = req.headers['x-forwarded-for'];
  let ip = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0].trim()
      : req.ip || req.socket?.remoteAddress || null;

  if (ip && ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 512);
  return {
    ip_address: ip,
    user_agent: userAgent,
  };
}

module.exports = {
  extractRequestContext,
};
