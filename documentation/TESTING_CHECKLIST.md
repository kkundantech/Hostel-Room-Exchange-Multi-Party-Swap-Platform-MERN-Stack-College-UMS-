# Complete Testing Checklist & Parity Verification Matrix

This checklist maps every original pytest, Vitest, integration, security, and visual verification requirement to concrete automated and manual verification gates.

---

## 1. Original Test Suites Parity Mapping (`source-reference/backend/`)

| Original Test File | Scenarios Covered | Target MERN Suite (`backend/tests/`) | Status |
| :--- | :--- | :--- | :--- |
| `tests/test_api_endpoints.py` | `/api/health/`, protected endpoints reject `401`, student/admin/warden role gates | `tests/healthAndRbac.test.js` | Pending |
| `tests/test_auth_and_eligibility.py` | Register/login, JWT payload/me, StudentProfile policy constraints, cooling-off, fee clearance, disciplinary hold, gender isolation | `tests/authAndEligibility.test.js` | Pending |
| `apps/accounts/test_otp_authorization.py` | AuthorizedStudent/Warden pre-auth, OTP request/verify/complete, wrong OTP lockout after 5 attempts, cooldown, resend, password reset revoking `session_version`, Super Admin suspend/revoke | `tests/otpAuthorization.test.js` | Pending |
| `apps/accounts/test_admin_modules.py` | Admin student/warden CRUD, CSV bulk import (duplicate/skip/invalid), deallocation, Super Admin identity management | `tests/adminModules.test.js` | Pending |
| `apps/accounts/test_room_warden_assignment.py` | Room live occupancy check, target bed conflict guard, room full warning, Single-Warden-Per-Hostel check & enforcement, unassign hostel | `tests/roomWardenAssignment.test.js` | Pending |
| `tests/test_policies.py` | `PolicyRule` CRUD, mandatory `change_reason`, `PolicyChangeLog` revision tracking, impact simulator (`POST /policies/simulate/`) | `tests/policies.test.js` | Pending |
| `tests/test_student_dashboard_features.py` | Active allocation (`/allocations/me/`), eligibility endpoint, create request (1 active limit, floor warning, cross-gender block), withdraw unlocks cycle, browse eligible rooms | `tests/studentDashboard.test.js` | Pending |
| `tests/test_matching_engine.py` | 2-way, 3-way, 4-way, 5-way cycles; cross-gender blocked; max cycle bound honored; canonical cycle deduplication; disjoint request matching | `tests/matchingEngine.test.js` | Pending |
| `tests/test_atomic_approval.py` | Unanimous consent -> `PENDING_APPROVAL`; decline rollback; 4-way atomic two-phase swap without bed collision; partial failure full rollback | `tests/atomicApproval.test.js` | Pending |
| `tests/test_vacant_room_approval.py` | Direct vacant bed approval by Warden; cross-gender room blocked; non-vacant bed blocked; out-of-scope hostel warden blocked; `TransferRecord` + `Approval` created | `tests/vacantRoomApproval.test.js` | Pending |
| `tests/test_concurrency_and_reconciliation.py` | Simultaneous `Promise.all` approval requests on same proposal (exactly 1 succeeds); double-execution idempotency guard; 100-transfer invariant audit (no duplicate student or bed allocations) | `tests/concurrencyReconciliation.test.js` | Pending |
| `tests/test_security_audit.py` | Cross-user IDOR (`withdraw` other's request, respond to foreign cycle), warden scope isolation, CSV/PDF transfer endpoints, immutable `AuditEntry` trail | `tests/securityAudit.test.js` | Pending |
| *(New)* MERN Hardening Suite | NoSQL `$gt`/`$ne` injection rejection, mass assignment rejection (`role` injection on register), malformed ObjectId `400/404` (no stack trace), rate limiter `429`, strict CORS block, bcrypt & JWT expiration/tampering | `tests/securityHardening.test.js` | Pending |

---

## 2. Frontend Testing Checklist (`frontend/`)

- [ ] **Unit & Component Tests (`npm test` / Vitest)**: Port and verify `src/__tests__/core.test.jsx` without breaking component behavior.
- [ ] **ESLint (`npm run lint`)**: Zero errors across all `src/**/*.{js,jsx}` files.
- [ ] **Production Build (`npm run build`)**: Clean Vite production bundle with zero unresolved imports or asset failures.

---

## 3. End-to-End Integration & Visual Regression Checklist (React -> Express -> MongoDB)

- [ ] **Public & Auth Journeys**:
  - [ ] Landing page hero, campus imagery, demo switcher modal, interactive 4-way demo visualizer render cleanly.
  - [ ] Login with Registration No., Warden ID, Admin Email; invalid credentials error toast; logout clears tokens & invalidates session.
  - [ ] Activate Account -> Verify OTP -> Set Password flow + Student/Warden registration modals + Forgot Password OTP flow.
- [ ] **Student Portal**:
  - [ ] Current room/bed allocation card & quick stats render real data (`allocation.bed.*`).
  - [ ] Browse available rooms filter & Request Swap submission (including cooling-off / floor warnings).
  - [ ] Multi-party proposal consent (Accept/Decline) & Withdrawal.
  - [ ] Transfer History & Download Transfer Letter PDF (`200 OK` valid PDF bytes).
- [ ] **Warden Portal**:
  - [ ] Pending Requests & Approval Queue tabs (Direct Vacant Bed assignment modal + Multi-Party Cycle approve/reject).
  - [ ] Rooms maintenance/exchange toggle & Occupancy view scoped strictly to assigned hostel.
  - [ ] Warden Reports & CSV export download.
- [ ] **Hostel Admin, Super Admin, Chief Warden & Dean Portals**:
  - [ ] Authorized Students/Wardens single add (with live occupancy & single-warden checks), room deallocation, hostel unassignment, CSV bulk import.
  - [ ] Hostels/Blocks/Rooms CRUD & Inventory reset.
  - [ ] Policy Editor + Impact Simulator + Policy History modal.
  - [ ] Matching Engine trigger (`cycles_found`, `proposals_created`) & Cycle Monitor.
  - [ ] Analytics charts (`by_cycle_length`, `hostel_stats`, 6-month trend) + Reports CSV download + P03/ERP/Email diagnostics.
  - [ ] Super Admin identity lifecycle (`suspend`, `reactivate`, `revoke`, `delete`), audit ledger filtering.
- [ ] **Responsive Viewport Checks**:
  - [ ] Desktop (`1440x900`), Tablet (`768x1024`), Mobile (`390x844`) layouts & sidebar drawers verified cleanly against preserved Tailwind CSS.
