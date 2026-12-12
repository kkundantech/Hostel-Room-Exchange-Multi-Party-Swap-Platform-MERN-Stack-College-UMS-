const request = require('supertest');
const createApp = require('../src/app');

describe('Platform Health & Security Middleware Baseline', () => {
  const app = createApp();

  test('GET /api/health/ returns 200 OK with connected MongoDB status', async () => {
    const res = await request(app).get('/api/health/');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  test('GET /healthz returns 200 OK', async () => {
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.runtime).toBe('nodejs');
  });

  test('Unknown route returns 404 JSON without stack trace', async () => {
    const res = await request(app).get('/api/v1/does-not-exist/');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.detail).toContain('Route not found');
    expect(res.body.stack).toBeUndefined();
  });

  test('Disallowed CORS origin is rejected with 403', async () => {
    const res = await request(app)
      .get('/api/health/')
      .set('Origin', 'https://malicious.example.com');
    expect(res.status).toBe(403);
  });
});
