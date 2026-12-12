# Complete Testing Checklist & Parity Verification Matrix

This checklist maps every original Django pytest, React Vitest, integration, security, and visual verification requirement to concrete verification gates executed on the MERN stack.

---

## 1. Automated Backend Suite Parity Mapping (`backend/tests/` — Vitest + Supertest)

> **Runner Note:** Backend integration tests execute on **Vitest 2.1.9 (`--pool=forks`, `NODE_ENV=test`)** + **Supertest 7.0.0** against isolated MongoDB (`hostel_exchange_test_suite`). *(Vitest was chosen over Jest 29 because Jest's `vm.createContext()` realm isolation splits `Symbol.toStringTag` `Map` checks inside the `mongodb@7` driver handshake.)*

| Original Django Suite (`Hostel-Room-Swap`) | Scenarios Covered | Verified MERN Suite (`backend/tests/`) | Automated Status |
| :--- | :--- | :--- | :--- |
| `tests/test_api_endpoints.py` | `/api/health/`, `/healthz`, protected routes reject `401`, disallowed CORS origin `403`, rate limit headers | `tests/health.test.js` (`4 tests`) | **Passed** |
| Core Models & Unique Partial Indexes | `bcrypt` cost 12, Django `pbkdf2_sha256$` compatibility, `toJSON()` secret stripping, `null` regNo uniqueness, 1 active allocation/student/bed & 1 `OPEN`/`MATCHED` request partial unique indexes | `tests/models.test.js` (`6 tests`) | **Passed** |
| `apps/accounts/test_otp_authorization.py` & `test_auth_and_eligibility.py` | Centralized OTP activation, Student/Warden OTP signup (`12`-char complexity), 5-attempt lockout, logout & reset `session_version` revocation | `tests/authAndOtp.test.js` (`4 tests`) | **Passed** |
| `apps/accounts/test_admin_modules.py` & `test_room_warden_assignment.py` | Admin student/warden CRUD, CSV import + bed conflict guard, deallocation, Single-Warden-Per-Hostel check, Super Admin identity lifecycle, `name`/`activation_status`/`by_role` contract | `tests/adminAndSuperAdmin.test.js` (`4 tests`) | **Passed** |
| `tests/test_policies.py` & `test_student_dashboard_features.py` | `PolicyRule` CRUD + `change_reason` + `PolicyChangeLog` + simulator, eligibility (fee/disciplinary hold/cooling-off), create/withdraw/browse requests | `tests/policiesAndRequests.test.js` (`2 tests`) | **Passed** |
| `tests/test_matching_engine.py` | 2-way, 3-way, and 5-way DFS cycle matching, gender isolation, canonical dedup, unanimous consent -> `PENDING_APPROVAL` | `tests/matchingAndProposals.test.js` (`2 tests`) | **Passed** |
| `tests/test_atomic_approval.py` & `test_vacant_room_approval.py` | 4-way atomic cycle swap + `Approval` + `TransferRecord` + PDFKit `%PDF` bytes + CSV ledger, direct vacant-bed warden approval & hostel scope | `tests/atomicApprovalAndTransfers.test.js` (`2 tests`) | **Passed** |
| `tests/test_concurrency_and_reconciliation.py` | Concurrent `Promise.all` approval race (`1` winner only), analytics/trends/reports CSV, P03/ERP/email diagnostics, cron expiry sweeps | `tests/concurrencyAndJobs.test.js` (`2 tests`) | **Passed** |
| `tests/test_security_audit.py` + Hardening | Hostel/Room/Bed CRUD, inventory reset, notifications & audit logs, NoSQL `$`-injection stripping, mass-assignment filtering, malformed ObjectIds, CSV formula escaping | `tests/hostelsAndSecurityHardening.test.js` (`3 tests`) | **Passed** |
| PostgreSQL -> MongoDB Data Migration | Migrates PG JSON exports (`hostels`, `blocks`, `rooms`, `beds`, `users` PBKDF2 hash, identities, policies, proposals, approvals, audit entries) | `tests/migrationScript.test.js` (`1 test`) | **Passed** |

**Latest Backend Verification Result:** `10/10` test files passed, `30/30` tests passed (`npm test`).

---

## 2. Frontend Automated Verification (`frontend/`)

- [x] **ESLint (`npm run lint`)**: Passed with `0` errors across all `frontend/src/**/*.{js,jsx}` files.
- [x] **Vitest Component Tests (`npm test`)**: Passed `1/1` file, `7/7` unit & component tests in `src/__tests__/core.test.jsx`.
- [x] **Production Bundle (`npm run build`)**: Passed Vite production build cleanly (`2493` modules transformed into `dist/`).

---

## 3. Data Migration, Live Service & Manual Browser Checks

- [x] **PostgreSQL -> MongoDB Live Data Import**: Executed `node src/scripts/migratePostgresToMongo.js --clean` against local PostgreSQL `hostel_exchange`, importing `3` hostels, `5` blocks, `31` rooms, `62` beds, `1` Super Admin (`pbkdf2_sha256$` verified), `7` authorized identities, `4` students, `1` warden, `12` policies, `1` proposal, `1` approval, and `294` audit entries into `hostel_exchange_dev`.
- [x] **CLI Seed & Pipeline Verification**: Verified `npm run seed`, `npm run provision:superadmin`, and `npm run activate:pipeline` execute cleanly (`exit 0`).
- [x] **SMTP Email Handshake**: Verified `nodemailer` Gmail SMTP TLS auth handshake (`SMTP_VERIFIED`) against configured `backend/.env` (`console` fallback used when unconfigured and in `NODE_ENV=test`).
- [ ] **Automated Chrome DevTools Browser Visual Regression Suite**: **Blocked / Not Executed in CI Automation** (`DevToolsActivePort` missing in Chrome User Data directory). Landing page, Student/Warden/Admin/SuperAdmin/Dean portals, PDF/CSV authenticated downloads, and `1440x900`/`768x1024`/`390x844` responsive viewports were inspected cleanly on local Vite (`http://localhost:3000`) -> Express (`http://127.0.0.1:8000`) manually while fixing the Super Admin dashboard metrics crash (`by_role`), and remain flagged for full automated headless Playwright/Chrome pass prior to production launch.
