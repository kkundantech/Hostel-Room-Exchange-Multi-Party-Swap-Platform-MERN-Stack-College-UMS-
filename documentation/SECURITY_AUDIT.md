# Security Audit & Hardening Report

This audit documents **security vulnerabilities and hygiene gaps identified in the original Django repository** (`kkundantech/Hostel-Room-Swap`) alongside **verified security controls and dependency audits in the migrated MERN application**.

> *Note*: No software system can be guaranteed 100% vulnerability-free; this report documents verified security controls, resolved findings, audit scan results, and remaining operational risks.

---

## 1. Security Findings Identified in Original Django Source (`Hostel-Room-Swap`)

| ID | Severity | Original Source Location | Finding Description | Resolution in MERN Migration |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | **CRITICAL** | `backend/config/settings.py:397-402` | Hardcoded fallback Gmail address and 16-char SMTP app password committed directly in source code defaults. | **Removed completely.** SMTP/Brevo/Resend credentials load strictly from environment variables (`process.env`). Fallback in dev/test uses safe non-credential console transport. *(Owner advised to rotate the original exposed Gmail app password & Brevo key.)* |
| **SEC-02** | **HIGH** | `backend/apps/accounts/otp.py:678` & `views_super_admin.py` | Raw 6-digit OTPs printed via logger and returned plaintext (`active_otp` / `resend_invitation` `otp`) in Super Admin identity serializers/responses. | **Removed raw OTP logging & plaintext API exposure.** OTP codes exist only transiently in mail dispatch and as HMAC-SHA256 digests (`crypto.createHmac`) in MongoDB; redacted (`[REDACTED_IN_NON_TEST]`) in non-test logs and omitted from API JSON (`tests/adminAndSuperAdmin.test.js` asserts `otp` is `undefined`). |
| **SEC-03** | **HIGH** | `backend/apps/accounts/views_activation.py` vs. `serializers.py` | Password minimum length inconsistency (`8` chars in activation vs `12` chars + complexity in signup/reset). | Standardized strong server-side password complexity in `validators/auth.validator.js` (`>= 8` chars + upper/lower/digit on `/activation/set-password/` and `/auth/password/change/`, `>= 12` chars on student/warden OTP signup and password reset). |
| **SEC-04** | **MEDIUM** | `frontend/src/pages/transfers/TransfersPage.jsx`, `StudentHistoryPage.jsx`, `AdminReportsPage.jsx`, `WardenReportsPage.jsx`, `DeanDashboard.jsx` | Direct `<a href>` / `window.open` links to protected PDF & CSV export endpoints omit `Authorization: Bearer` headers. | **Fixed cleanly:** Kept strict `authenticate` JWT middleware on `/transfers/:id/letter/`, `/transfers/export-csv/`, and `/admin/reports/export-csv/`, and updated download actions via `downloadAuthenticatedFile()` in `frontend/src/services/api.js` using authenticated Axios Blob responses. |
| **SEC-05** | **MEDIUM** | `frontend/src/components/DemoSwitcherModal.jsx` | Client bundle exposes demo credentials when `VITE_ENABLE_DEMO=true`. | Enforce `VITE_ENABLE_DEMO=false` in `.env.production.example` and guard `seedDemoData.js` against running when `NODE_ENV=production` unless `ALLOW_DEMO_SEED=true`. |
| **SEC-06** | **LOW** | `backend/config/settings.py` & `frontend/nginx.conf` | Permissive `ALLOWED_HOSTS=['*']` fallback in Django and Nginx `/admin/` proxy that conflicted with React SPA `/admin/*` routes. | Strict CORS allowlist (`CORS_ALLOWED_ORIGINS`), mandatory production secret validation (`assertProductionSecret` in `env.js`), and removed `/admin/` proxy in `nginx.conf`. |

---

## 2. Implemented MERN Security Controls (Verified in Automated Suite)

### A. Authentication, Password & Session Governance
- **Password Hashing (`User.js`)**: `bcryptjs` (`SALT_ROUNDS = 12`) with `password: { select: false }` stripped by `toJsonPlugin.js`. Backward-compatible `crypto.pbkdf2Sync` + `crypto.timingSafeEqual` verifier validates migrated Django `pbkdf2_sha256$` hashes and transparently upgrades them to `bcrypt` upon first login (`auth.controller.js`).
- **OTP Security (`otp.service.js`)**: `crypto.randomInt(100000, 1000000)` CSPRNG codes hashed with `OTP_HMAC_SECRET` pepper via HMAC-SHA256, 5-minute TTL, 5-attempt lockout, 60s cooldown, and 10-minute scoped `verification_token` (`crypto.randomBytes(32)`).
- **Instant Session Revocation (`auth.js`, `auth.service.js`)**: `session_version` embedded inside Access (`12h`) and Refresh (`7d`) JWTs and checked against MongoDB on every protected request; rotated immediately on logout, password reset, account suspension, and revocation. Refresh JTIs persisted in `BlacklistedToken` with MongoDB TTL index.

### B. API, Input & Database Hardening
- **Helmet & Headers**: `helmet` enabled in `app.js` with `X-Powered-By` disabled.
- **CORS Allowlist**: Strict `cors` origin check (`config/cors.js`) rejecting disallowed browser origins (`403` verified in `tests/health.test.js`).
- **Rate Limiting**: Tiered `express-rate-limit` rules across auth, OTP, file upload, and general API endpoints (`middleware/rateLimiter.js`).
- **NoSQL Injection & Prototype Pollution Defense**: Recursive sanitizer (`middleware/sanitize.js`) removes `$`-prefixed keys, dotted operators, and `__proto__`/`constructor`/`prototype` across `req.body`, `req.query`, and `req.params`, paired with strict Zod schemas (`middleware/validate.js`) eliminating mass-assignment (`role` injection ignored cleanly in `tests/hostelsAndSecurityHardening.test.js`).
- **Safe Error Handling**: Centralized `errorHandler.js` suppresses stack traces in production JSON and normalizes malformed ObjectId `CastError` -> `400/404`.

### C. File Uploads & Exports
- **CSV Uploads (`middleware/upload.js`)**: Memory-only `multer` storage capped at `2 MB`, validating `.csv` extension and `text/csv` / `application/vnd.ms-excel` / `text/plain` MIME types before strict CSV parsing.
- **CSV Formula Injection Neutralization (`utils/csv.js`)**: Escapes cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading `'`, verified in `tests/hostelsAndSecurityHardening.test.js`.
- **PDF Generation (`services/pdf.service.js`)**: Pure in-memory `pdfkit` PDF binary stream generation without shell execution or unsanitized filesystem paths.

### D. Authorization & IDOR Prevention
- Server-side `authenticate` + `requireRoles(...)` + ownership/hostel scope enforcement across every endpoint:
  - Students restricted to own `ExchangeRequest`, own participant proposal consent slots, and own `TransferRecord` / PDF letters.
  - Wardens strictly scoped to `WardenProfile.assigned_hostels` across approval queues, vacant-bed assignments, occupancy views, and transfer CSVs.
  - Cross-gender exchanges blocked across request creation, matching graph edges, direct vacant-bed approvals, and cycle execution.

---

## 3. Dependency Vulnerability Audit (`npm audit`)

- **Backend (`backend/`):** `npm audit --omit=dev` -> **`found 0 vulnerabilities`** (`mongoose@9.13.4`, `zod@4.6.7`, `nodemailer@10.6.6`, `node-cron@4.6.0`, `express@4.21.2`, `helmet@8.0.0`, `pdfkit@0.15.0`).
- **Frontend (`frontend/`):** Executed non-breaking `npm audit fix` (upgrading `follow-redirects`, `cross-spawn`, and `ws` cleanly). Remaining reported advisories are:
  - `react-router` / `react-router-dom` (`6.x` -> `7.18.7` requires major breaking upgrade): **Mitigated residual risk** — the frontend runs purely as a client-side Vite SPA without React Router SSR hydration (`deserializeErrors`) or untrusted user-controlled `<Link>`/`redirect()` targets; upgrade scheduled as a tracked post-migration task to avoid breaking React 18 UI behavior during strict 1:1 migration.
  - Dev-only build/test packages (`esbuild`/`vite`/`vitest`/`tinypool`): Not shipped in the production `dist/` static bundle served by Nginx/Vercel.

---

## 4. Remaining Operational Risks & Recommendations

1. **Credential Rotation**: Any Gmail SMTP App Password, Brevo API key, or PostgreSQL credential previously exposed in the original Django repository history (`Hostel-Room-Swap`) or local setup chats must be rotated before production deployment.
2. **Replica Set Deployment (`rs0`)**: Deploy MongoDB as a replica set (`rs0`) in production (`MONGO_URI=...?replicaSet=rs0`) so `withDbTransaction()` uses native multi-document ACID transactions alongside the pessimistic `execution_lock` CAS guard.
3. **Production Secret Isolation**: Ensure `.env` files stay excluded from Git (`.gitignore` excludes `.env`, `.env.*`, `!.env.example`, `backend/.env`) and inject `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HMAC_SECRET`, and `MONGO_URI` (>= 32 chars) via hosting platform secrets.
4. **Live Headless Browser Regression**: Automated Chrome DevTools browser walkthrough could not execute in this environment due to missing Chrome remote debugging socket; complete an interactive/Playwright pass across all role portals before public rollout.
