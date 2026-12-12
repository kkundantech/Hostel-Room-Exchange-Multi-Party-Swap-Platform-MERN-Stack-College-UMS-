/**
 * DRF-compatible pagination helper returning { count, next, previous, results }.
 */
function paginateArray(items, req, defaultPageSize = 100) {
  const count = items.length;
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const requestedSize = Number.parseInt(req.query.page_size, 10) || defaultPageSize;
  const pageSize = Math.min(Math.max(1, requestedSize), 1000);

  const start = (page - 1) * pageSize;
  const results = items.slice(start, start + pageSize);
  const hasNext = start + pageSize < count;
  const hasPrev = page > 1;

  const basePath = `${req.baseUrl || ''}${req.path || ''}`;
  return {
    count,
    next: hasNext ? `${basePath}?page=${page + 1}&page_size=${pageSize}` : null,
    previous: hasPrev ? `${basePath}?page=${page - 1}&page_size=${pageSize}` : null,
    results,
  };
}

module.exports = {
  paginateArray,
};
