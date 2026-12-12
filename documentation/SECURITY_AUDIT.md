# Security Audit & Hardening Report

This audit documents **security vulnerabilities and hygiene gaps identified in the original Django repository** (`source-reference/`) alongside **mandatory controls engineered into the migrated MERN application**.

> *Note*: No software system can be guaranteed 100% vulnerability-free; this report tracks verified controls, resolved findings, and residual operational risks.

---

## 1. Security Findings Identified in Original Source (`source-reference/`)

| ID | Severity | Source Location | Finding Description | Resolution in MERN Migration |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | **CRITICAL** | `backend/config/settings.py:397-402` | Hardcoded fallback Gmail address (`EMAIL_HOST_USER`) and 16-char SMTP app password (`EMAIL_HOST_PASSWORD`) committed directly in source code defaults. | **Removed completely.** SMTP/Brevo/Resend credentials load strictly from environment variables (`process.env`). Fallback in dev/test uses safe non-credential console/memory transport. *(Source owner advised to rotate the exposed Gmail app password immediately.)* |
| **SEC-02** | **HIGH** | `backend/apps/accounts/otp.py:678` & `views_super_admin.py` | Raw 6-digit OTPs printed via `logger.info` and returned plaintext (`active_otp` / `resend_invitation` `otp`) in Super Admin identity serializers/responses. | **Removed raw OTP logging & plaintext API exposure.** OTP codes exist only transiently inside the email dispatch helper and HMAC-SHA256 digest (`crypto.createHmac`) in MongoDB; never logged or returned in API payloads. |
| **SEC-03** | **HIGH** | `backend/apps/accounts/views_activation.py` vs. `serializers.py` | Password minimum length inconsistency (`8` chars in activation vs `12` chars + complexity in signup/reset). | Standardize strong server-side password policy (`>= 8` chars + uppercase + lowercase + digit, matching `SetPasswordPage.jsx`, while enforcing `>= 12` complexity on signup/reset routes where modals require 12 chars — preserving both UI validations securely). |
| **SEC-04** | **MEDIUM** | `frontend/src/pages/transfers/TransfersPage.jsx`, `AdminReportsPage.jsx`, `WardenReportsPage.jsx`, `DeanDashboard.jsx` | Direct `<a href>` / `window.open` links to protected PDF & CSV export endpoints omit `Authorization: Bearer` headers, forcing either broken downloads or weaker auth patterns. | **Fixed cleanly:** Keep strict `authenticate` middleware on all PDF/CSV endpoints AND update download buttons minimally to fetch authenticated Blob responses via `apiClient` and trigger browser file saves. |
| **SEC-05** | **MEDIUM** | `frontend/src/components/DemoSwitcherModal.jsx` | Client bundle shows demo credentials (`Role@123`) when `VITE_ENABLE_DEMO=true`. | Keep `VITE_ENABLE_DEMO=false` mandatory in production `.env.production.example` and guard demo seeding CLI scripts against accidental production runs. |
| **SEC-06** | **LOW** | `backend/apps/policies/views.py` / DRF defaults | Generic `drf` `ALLOWED_HOSTS=['*']` fallback in `settings.py` when env unset. | Replace with strict CORS allowlist validation (`CORS_ALLOWED_ORIGINS`) and fail-closed production secret assertions on startup (`NODE_ENV=production` rejects missing/weak `JWT_ACCESS_SECRET` / `MONGO_URI`). |

---

## 2. Implemented MERN Security Controls Checklist

### A. Authentication, Password & Session Governance
- **Password Hashing**: `bcryptjs` (`SALT_ROUNDS = 12`), constant-time comparisons, `password: { select: false }` on `User` schema so hashes never serialize.
- **OTP Security**: `crypto.randomInt(100000, 1000000)` CSPRNG codes hashed with server pepper via `HMAC-SHA256`, 5-minute expiration, 5-attempt lockout, resend cooldown (`60s`), and one-time scoped `verification_token` (`crypto.randomBytes(32)`).
- **Instant Session Revocation**: `session_version` claim embedded inside both Access (`12h`) and Refresh (`7d`) JWTs and checked against MongoDB on every protected request; incremented on logout, password reset, suspension, or revocation. Refresh token JTIs stored in `BlacklistedToken` with MongoDB TTL cleanup.

### B. API & Input Hardening
- **Helmet**: Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, removing `X-Powered-By`).
- **Strict CORS Allowlist**: Explicit configured origins (`localhost:3000/5173` in dev, `FRONTEND_URL` in prod), credentials controlled safely.
- **Rate Limiting**: Tiered `express-rate-limit` policies (strict low limits on login, OTP request/verify, password reset; moderate global API limits).
- **NoSQL Injection & Prototype Pollution Defense**: Custom Express request sanitizer stripping `$`-prefixed keys and `__proto__`/`constructor` across `req.body`, `req.query`, `req.params`, combined with strict **Zod** schemas allowing only whitelisted fields (zero mass-assignment!).
- **Safe Error Handling**: Never leak stack traces or raw Mongo/Mongoose internal errors in API JSON; distinguish operational `4xx` validation/auth failures from scrubbed `500` server errors.

### C. File Uploads & Exports
- **CSV Bulk Uploads**: `multer` memory storage (`2 MB` max size limit), extension & MIME validation (`.csv`, `text/csv`, `application/vnd.ms-excel`, `text/plain`), UTF-8 formula/CSV injection sanitization on generated CSV exports (neutralizing leading `=`, `+`, `-`, `@`), no unsanitized disk writes.
- **PDF Generation**: Generated purely in memory via `pdfkit` from verified MongoDB records with sanitized filenames (`transfer_letter_<safeId>.pdf`).

### D. Authorization & IDOR Prevention
- Server-side `authenticate` + `requireRoles(...)` + resource ownership/scope verification on every controller:
  - Students can only view/withdraw their own `ExchangeRequest`, respond only to `ExchangeProposal`s containing their participant slot, and view/download their own `TransferRecord`s.
  - Wardens are strictly scoped to their `WardenProfile.assigned_hostels` for approvals queue, request approvals/rejections, room toggles, student listings, and transfer exports (`CHIEF_WARDEN` & `HOSTEL_ADMIN` have campus-wide visibility).
  - Cross-gender swaps are doubly blocked at request validation, matching graph construction, direct vacant-bed allocation, and atomic execution.

---

## 3. Remaining Operational Risks & Recommendations

1. **Source Repo Secret Rotation**: Because `source-reference` history contains an exposed SMTP app password in `backend/config/settings.py`, the repository owner should revoke and regenerate that Google App Password immediately.
2. **TLS & Reverse Proxy**: In production deployment, run Node/Express behind an HTTPS reverse proxy (Nginx / Render / Railway TLS termination) and restrict MongoDB network access via VPC firewall & SCRAM-SHA-256 authentication.
3. **Production Monitoring**: Forward structured JSON audit logs (`AuditEntry`) and Express HTTP logs to an external tamper-evident log sink in multi-instance deployments.
