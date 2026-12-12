const request = require('supertest');
const createApp = require('../src/app');
const User = require('../src/models/User');
const Hostel = require('../src/models/Hostel');
const Notification = require('../src/models/Notification');
const { toCsvString } = require('../src/utils/csv');
const { signJwtTokens } = require('../src/services/auth.service');

const app = createApp();

describe('Phase 7 Hostels, Rooms, Notifications, Audit & Security Hardening', () => {
  test('Hostels, Rooms, Auto-Beds, Maintenance Toggle, Vacant Beds, Check-Warden & Reset Inventory work end-to-end', async () => {
    const admin = await User.create({
      username: 'infra_adm',
      email: 'infra_adm@hostel.edu',
      password: 'Password@1234',
      role: 'HOSTEL_ADMIN',
      account_status: 'ACTIVE',
    });
    const token = signJwtTokens(admin).access;

    const hRes = await request(app)
      .post('/api/v1/hostels/')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Boys Hostel 9', code: 'BH9', hostel_category: 'BOYS', total_floors: 3 });
    expect(hRes.status).toBe(201);
    const hostelId = hRes.body.id;

    const checkWarden = await request(app)
      .get('/api/v1/hostels/check-warden/?hostel_code=BH9')
      .set('Authorization', `Bearer ${token}`);
    expect(checkWarden.status).toBe(200);
    expect(checkWarden.body.assigned).toBe(false);

    const rmRes = await request(app)
      .post('/api/v1/rooms/')
      .set('Authorization', `Bearer ${token}`)
      .send({ hostel_id: hostelId, room_number: '301', floor: 3, room_type: 'TRIPLE', capacity: 3 });
    expect(rmRes.status).toBe(201);
    expect(rmRes.body.beds).toHaveLength(3);

    const occRes = await request(app)
      .get('/api/v1/rooms/check-occupancy/?hostel_code=BH9&room_number=301&bed_number=B')
      .set('Authorization', `Bearer ${token}`);
    expect(occRes.status).toBe(200);
    expect(occRes.body.available_beds).toEqual(['A', 'B', 'C']);

    // Toggle maintenance hold
    const maintRes = await request(app)
      .patch(`/api/v1/rooms/${rmRes.body.id}/`)
      .set('Authorization', `Bearer ${token}`)
      .send({ is_active: false });
    expect(maintRes.status).toBe(200);
    expect(maintRes.body.is_active).toBe(false);

    // Maintenance room beds excluded from vacant beds
    const vacant0 = await request(app)
      .get('/api/v1/beds/vacant/')
      .set('Authorization', `Bearer ${token}`);
    expect(vacant0.body.results).toHaveLength(0);

    // Clear maintenance -> 3 vacant beds appear
    await request(app)
      .patch(`/api/v1/rooms/${rmRes.body.id}/`)
      .set('Authorization', `Bearer ${token}`)
      .send({ is_active: true });

    const vacant1 = await request(app)
      .get('/api/v1/beds/vacant/')
      .set('Authorization', `Bearer ${token}`);
    expect(vacant1.body.results).toHaveLength(3);

    const resetRes = await request(app)
      .post('/api/v1/rooms/reset_inventory/')
      .set('Authorization', `Bearer ${token}`);
    expect(resetRes.status).toBe(200);

    const afterResetRooms = await request(app)
      .get('/api/v1/rooms/')
      .set('Authorization', `Bearer ${token}`);
    expect(afterResetRooms.body.results).toHaveLength(0);
  });

  test('Notifications read lifecycle and Audit logs filtering behave accurately', async () => {
    const u = await User.create({
      username: 'notif_user',
      email: 'notif@hostel.edu',
      password: 'Password@1234',
      role: 'HOSTEL_ADMIN',
      account_status: 'ACTIVE',
    });
    const token = signJwtTokens(u).access;

    const n1 = await Notification.create({ recipient: u._id, title: 'N1', message: 'First alert' });
    await Notification.create({ recipient: u._id, title: 'N2', message: 'Second alert' });

    const c1 = await request(app).get('/api/v1/notifications/unread-count/').set('Authorization', `Bearer ${token}`);
    expect(c1.body.unread_count).toBe(2);

    await request(app).post(`/api/v1/notifications/${n1._id}/read/`).set('Authorization', `Bearer ${token}`);
    const c2 = await request(app).get('/api/v1/notifications/unread-count/').set('Authorization', `Bearer ${token}`);
    expect(c2.body.unread_count).toBe(1);

    await request(app).post('/api/v1/notifications/read-all/').set('Authorization', `Bearer ${token}`);
    const c3 = await request(app).get('/api/v1/notifications/unread-count/').set('Authorization', `Bearer ${token}`);
    expect(c3.body.unread_count).toBe(0);

    await Hostel.create({ name: 'Audit Hostel', code: 'AH1', hostel_category: 'BOYS' });
    await request(app).post('/api/v1/admin/integrations/p03/sync/').set('Authorization', `Bearer ${token}`);
    const auditRes = await request(app)
      .get('/api/v1/audit-logs/?action=P03_SYNC_EXECUTED')
      .set('Authorization', `Bearer ${token}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.results.length).toBeGreaterThanOrEqual(1);
  });

  test('Security Hardening: NoSQL injection stripped, privilege mass-assignment ignored, malformed IDs safe, CSV formulas neutralized', async () => {
    await User.create({
      username: '12399999',
      email: 'victim@hostel.edu',
      password: 'Password@1234',
      role: 'STUDENT',
      registration_number: '12399999',
      account_status: 'ACTIVE',
    });

    // Attempt NoSQL $ne selector bypass in login identifier/password
    const nosqlLogin = await request(app)
      .post('/api/v1/auth/login/')
      .send({ identifier: { $ne: '' }, password: { $gt: '' } });
    expect(nosqlLogin.status).toBe(400);

    // Attempt role escalation via legacy register mass assignment
    const regEscalation = await request(app)
      .post('/api/v1/auth/register/')
      .send({
        email: 'hacker@hostel.edu',
        password: 'HackerPassword@123',
        registration_number: '12388888',
        role: 'SUPER_ADMIN',
        is_staff: true,
      });
    expect(regEscalation.status).toBe(201);
    expect(regEscalation.body.user.role).toBe('STUDENT');
    expect(regEscalation.body.user.is_staff).toBe(false);

    // Malformed ObjectId returns clean 400 without stack trace
    const badIdRes = await request(app)
      .get('/api/v1/exchange-requests/not-a-valid-objectid/')
      .set('Authorization', `Bearer ${regEscalation.body.access}`);
    expect(badIdRes.status).toBe(400);
    expect(badIdRes.body.stack).toBeUndefined();

    // CSV formula injection neutralized cleanly
    const csv = toCsvString(['Formula'], [['=CMD|calc']]);
    expect(csv).toContain("'=CMD|calc");

    // Unauthenticated access rejected with 401
    const unauth = await request(app).get('/api/v1/transfers/');
    expect(unauth.status).toBe(401);
  });
});
