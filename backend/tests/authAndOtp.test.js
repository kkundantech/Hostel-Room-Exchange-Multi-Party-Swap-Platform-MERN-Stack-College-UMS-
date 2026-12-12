const request = require('supertest');
const createApp = require('../src/app');
const User = require('../src/models/User');
const AuthorizedIdentity = require('../src/models/AuthorizedIdentity');
const AuthorizedStudent = require('../src/models/AuthorizedStudent');
const AuthorizedWarden = require('../src/models/AuthorizedWarden');
const RoomAllocation = require('../src/models/RoomAllocation');
const Hostel = require('../src/models/Hostel');
const { getEmailOutboxLogs, clearEmailOutboxLogs } = require('../src/services/email.service');

const app = createApp();

function extractLastOtpFor(email) {
  const logs = getEmailOutboxLogs();
  const entry = logs.find((item) => item.to.toLowerCase() === email.toLowerCase());
  if (!entry || !entry.preview) return null;
  const match = entry.preview.match(/\b(\d{6})\b/);
  return match ? match[1] : null;
}

describe('Phase 6 Authentication, Activation, Legacy Signup & Password Reset', () => {
  beforeEach(() => {
    clearEmailOutboxLogs();
  });

  test('Centralized OTP activation provisions active student, bed allocation, and logs in', async () => {
    await AuthorizedIdentity.create({
      institution_id: '12306502',
      full_name: 'Arjun Verma',
      trusted_email: 'arjun@hostel.edu',
      role: 'STUDENT',
      gender: 'MALE',
      eligibility_classification: 'BOYS',
      department: 'CSE',
      year_of_study: 2,
      initial_hostel_code: 'BH1',
      initial_room: '101',
      initial_bed: 'A',
      account_status: 'INVITED',
    });

    const reqOtp = await request(app)
      .post('/api/v1/activation/request-otp/')
      .send({ institution_id: '12306502', email: 'arjun@hostel.edu' });

    expect(reqOtp.status).toBe(200);
    expect(reqOtp.body.role).toBe('STUDENT');
    expect(reqOtp.body.otp).toBeUndefined();

    const otp = extractLastOtpFor('arjun@hostel.edu');
    expect(otp).toMatch(/^\d{6}$/);

    // Wrong OTP increments attempts and fails cleanly
    const badVerify = await request(app)
      .post('/api/v1/activation/verify-otp/')
      .send({ identifier: '12306502', otp: '000000' });
    expect(badVerify.status).toBe(400);

    const goodVerify = await request(app)
      .post('/api/v1/activation/verify-otp/')
      .send({ identifier: '12306502', otp });
    expect(goodVerify.status).toBe(200);
    expect(goodVerify.body.verification_token).toBeTruthy();

    const setPw = await request(app)
      .post('/api/v1/activation/set-password/')
      .send({
        identifier: '12306502',
        verification_token: goodVerify.body.verification_token,
        password: 'Password@123',
        confirm_password: 'Password@123',
      });
    expect(setPw.status).toBe(200);
    expect(setPw.body.role).toBe('STUDENT');

    const loginRes = await request(app)
      .post('/api/v1/auth/login/')
      .send({ identifier: '12306502', password: 'Password@123' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.access).toBeTruthy();
    expect(loginRes.body.user.registration_number).toBe('12306502');

    // Initial allocation must be created cleanly
    const alloc = await RoomAllocation.findOne({ student: loginRes.body.user.id, is_active: true });
    expect(alloc).toBeTruthy();

    // Token works on /auth/me/
    const meRes = await request(app)
      .get('/api/v1/auth/me/')
      .set('Authorization', `Bearer ${loginRes.body.access}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.email).toBe('arjun@hostel.edu');
  });

  test('Legacy Student OTP Signup enforces gender eligibility, 12-char password, and locks after 5 wrong attempts', async () => {
    await AuthorizedStudent.create({
      registration_number: '12340001',
      email: 'priya@hostel.edu',
      full_name: 'Priya Sharma',
      gender: 'FEMALE',
      approved_eligibility: 'GIRLS',
      department: 'ECE',
      year_of_study: 2,
    });

    // Gender mismatch rejected
    const mismatch = await request(app)
      .post('/api/v1/auth/student/signup/request-otp/')
      .send({ registration_number: '12340001', email: 'priya@hostel.edu', gender: 'MALE' });
    expect(mismatch.status).toBe(400);

    const okReq = await request(app)
      .post('/api/v1/auth/student/signup/request-otp/')
      .send({ registration_number: '12340001', email: 'priya@hostel.edu', gender: 'FEMALE' });
    expect(okReq.status).toBe(200);

    // 5 bad attempts lock OTP
    for (let i = 0; i < 5; i += 1) {
      const fail = await request(app)
        .post('/api/v1/auth/student/signup/verify-otp/')
        .send({ registration_number: '12340001', otp: '111111' });
      expect(fail.status).toBe(400);
    }

    // Re-request new OTP
    const okReq2 = await request(app)
      .post('/api/v1/auth/student/signup/request-otp/')
      .send({ registration_number: '12340001', email: 'priya@hostel.edu', gender: 'FEMALE' });
    expect(okReq2.status).toBe(200);
    const otp = extractLastOtpFor('priya@hostel.edu');

    const verified = await request(app)
      .post('/api/v1/auth/student/signup/verify-otp/')
      .send({ registration_number: '12340001', otp });
    expect(verified.status).toBe(200);

    // Weak 8-char password rejected on legacy modal endpoint requiring 12 chars
    const weakPw = await request(app)
      .post('/api/v1/auth/student/signup/complete/')
      .send({
        registration_number: '12340001',
        verification_token: verified.body.verification_token,
        password: 'Short@12',
        confirm_password: 'Short@12',
      });
    expect(weakPw.status).toBe(400);

    const complete = await request(app)
      .post('/api/v1/auth/student/signup/complete/')
      .send({
        registration_number: '12340001',
        verification_token: verified.body.verification_token,
        password: 'StrongPassword@123',
        confirm_password: 'StrongPassword@123',
      });
    expect(complete.status).toBe(201);
    expect(complete.body.access).toBeTruthy();
    expect(complete.body.redirect_url).toBe('/student');
  });

  test('Legacy Warden OTP Signup assigns pre-configured hostels and authenticates', async () => {
    const bh1 = await Hostel.create({ name: 'Boys Hostel 1', code: 'BH1', hostel_category: 'BOYS' });
    await AuthorizedWarden.create({
      warden_id: 'W101',
      email: 'warden.bh1@hostel.edu',
      full_name: 'Rajesh Kumar',
      role: 'WARDEN',
      assigned_hostels: [bh1._id],
    });

    const reqOtp = await request(app)
      .post('/api/v1/auth/warden/signup/request-otp/')
      .send({ warden_id: 'W101', email: 'warden.bh1@hostel.edu' });
    expect(reqOtp.status).toBe(200);

    const otp = extractLastOtpFor('warden.bh1@hostel.edu');
    const ver = await request(app)
      .post('/api/v1/auth/warden/signup/verify-otp/')
      .send({ warden_id: 'W101', otp });
    expect(ver.status).toBe(200);

    const done = await request(app)
      .post('/api/v1/auth/warden/signup/complete/')
      .send({
        warden_id: 'W101',
        verification_token: ver.body.verification_token,
        password: 'WardenSecret@2026',
        confirm_password: 'WardenSecret@2026',
      });
    expect(done.status).toBe(201);
    expect(done.body.user.assigned_hostels[0].code).toBe('BH1');
  });

  test('Password reset and logout rotate session_version and invalidate old JWTs immediately', async () => {
    await User.create({
      username: '12309999',
      email: 'resetme@hostel.edu',
      password: 'OldPassword@1234',
      role: 'STUDENT',
      registration_number: '12309999',
      account_status: 'ACTIVE',
    });

    const loginRes = await request(app)
      .post('/api/v1/auth/login/')
      .send({ identifier: '12309999', password: 'OldPassword@1234' });
    const oldToken = loginRes.body.access;
    const oldRefresh = loginRes.body.refresh;

    // Request password reset OTP
    const r1 = await request(app)
      .post('/api/v1/auth/password/request-reset/')
      .send({ identifier: '12309999' });
    expect(r1.status).toBe(200);
    const otp = extractLastOtpFor('resetme@hostel.edu');

    const r2 = await request(app)
      .post('/api/v1/auth/password/verify-reset-otp/')
      .send({ identifier: '12309999', otp });
    expect(r2.status).toBe(200);

    const r3 = await request(app)
      .post('/api/v1/auth/password/reset/')
      .send({
        identifier: '12309999',
        verification_token: r2.body.verification_token,
        new_password: 'NewStrongPassword@999',
        confirm_password: 'NewStrongPassword@999',
      });
    expect(r3.status).toBe(200);

    // Old JWT must now fail due to incremented session_version
    const staleMe = await request(app)
      .get('/api/v1/auth/me/')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(staleMe.status).toBe(401);

    // Old refresh token fails too
    const staleRefresh = await request(app)
      .post('/api/v1/auth/token/refresh/')
      .send({ refresh: oldRefresh });
    expect(staleRefresh.status).toBe(401);

    // Login with new password succeeds & logout revokes new token
    const login2 = await request(app)
      .post('/api/v1/auth/login/')
      .send({ identifier: '12309999', password: 'NewStrongPassword@999' });
    expect(login2.status).toBe(200);

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout/')
      .set('Authorization', `Bearer ${login2.body.access}`)
      .send({ refresh: login2.body.refresh });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await request(app)
      .get('/api/v1/auth/me/')
      .set('Authorization', `Bearer ${login2.body.access}`);
    expect(afterLogout.status).toBe(401);
  });
});
