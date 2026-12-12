# HostelSwap — Complete Feature Inventory & Traceability Matrix

This document inventories every feature discovered during the full code audit of the original Django + React repository (`kkundantech/Hostel-Room-Swap`) and provides a **Feature Traceability Matrix** tracking 1:1 parity in the MERN migration.

---

## 1. Domain Feature Breakdown

### Module A: Authentication, Activation & Password Lifecycle
- **F-01 Institutional Login (`POST /api/v1/auth/login/`)**: Supports login by University Registration Number (8 chars), Warden Staff ID (`W101`), username, or email. Verifies password against bcrypt hash, enforces `is_active` and `account_status === 'ACTIVE'` (blocking `INVITED`, `SUSPENDED`, `REVOKED`), checks role portal restrictions if specified, updates `last_login`, issues 12h access + 7d refresh JWT tokens bound to `session_version`, and logs `USER_LOGIN` audit entry.
  - *Source*: `apps/accounts/views.py`, `serializers.py`, `LoginPage.jsx`, `AuthContext.jsx`
- **F-02 JWT Token Refresh (`POST /api/v1/auth/token/refresh/`)**: Validates refresh token signature, type, non-blacklisted status, and matching `session_version` + `account_status === 'ACTIVE'`; rotates refresh token and blacklists prior token when enabled.
  - *Source*: `config/settings.py (SIMPLE_JWT)`, `apps/accounts/authentication.py`, `frontend/src/services/api.js`
- **F-03 Session Introspection, Profile & Password Change (`/auth/me/`, `/auth/session/`, `/auth/password/change/`, `/auth/logout/`)**: Fetches authenticated user profile (nested `student_profile` or `warden_profile`, `assigned_hostels`), rotates `session_version` and blacklists refresh token on logout, validates current password + strong new password on change.
  - *Source*: `apps/accounts/views.py`, `WardenProfilePage.jsx`
- **F-04 Centralized Account Activation (`/activation/{request-otp,verify-otp,set-password}/`)**: Unified 3-step OTP onboarding for `AuthorizedIdentity` (students, wardens, chief wardens, admins, deans): request 6-digit HMAC-SHA256 OTP (`5 min` TTL, `15-60s` cooldown), verify OTP (`<= 5` attempts) to receive scoped `verification_token` (`10 min` TTL), set password (`>= 8` chars + complexity), create/link `User` + profile, set status `ACTIVE`, create `RoomAllocation` for students with initial bed, emit audit entries & confirmation email.
  - *Source*: `apps/accounts/views_activation.py`, `otp.py`, `ActivateAccountPage.jsx`, `VerifyOtpPage.jsx`, `SetPasswordPage.jsx`
- **F-05 Legacy Student OTP Signup (`/auth/student/signup/{request-otp,verify-otp,complete}/`)**: Pre-authorized 8-digit registration + email + gender check against `AuthorizedStudent` & `AuthorizedIdentity`, 6-digit OTP verification, `12+ char` password setup + `User` + `StudentProfile` + initial `RoomAllocation` provisioning.
  - *Source*: `apps/accounts/views.py`, `StudentRegisterModal.jsx`
- **F-06 Legacy Warden OTP Signup (`/auth/warden/signup/{request-otp,verify-otp,complete}/`)**: Pre-authorized staff ID + email check against `AuthorizedWarden` & `AuthorizedIdentity`, 6-digit OTP verification, `12+ char` password setup + `User` + `WardenProfile` + assigned hostels, returning JWT tokens for auto-login.
  - *Source*: `apps/accounts/views.py`, `WardenRegisterModal.jsx`
- **F-07 Institutional Password Reset (`/auth/password/{request-reset,verify-reset-otp,reset}/` + legacy link reset)**: Accepts RegNo / Staff ID / Email, verifies OTP challenge (`PURPOSE_PASSWORD_RESET`), grants signed reset token, hashes new password, increments `session_version` to revoke old JWTs, resets account status to `ACTIVE` if needed. Also preserves `reset-link/` and `reset/confirm/` compatibility routes.
  - *Source*: `apps/accounts/views.py`, `ForgotPasswordModal.jsx`
- **F-08 Legacy Open Registration Route (`/auth/register/`)**: Preserved compatibility endpoint validating registration data and preventing duplicate email/reg number.

### Module B: Institutional Pre-Authorization & Super Admin Governance
- **F-09 Admin Student Roster CRUD (`/admin/authorized-students/`)**: Create, inspect, search, update status/eligibility (`BOYS` / `GIRLS`), and delete `AuthorizedStudent` records. Auto-provisions `Hostel`, `HostelBlock`, `Room`, `Bed`, and syncs active `RoomAllocation` on create/update while enforcing capacity and bed occupancy conflict guards.
  - *Source*: `apps/accounts/views.py`, `apps/hostels/services.py`, `AdminAuthorizedStudentsPage.jsx`
- **F-10 Student Room Deallocation (`/admin/authorized-students/:id/deallocate-room/`, `/super-admin/authorized-identities/:id/deallocate-room/`)**: Vacates an occupied bed cleanly (`is_active: false`), marks bed available, clears student initial room/bed markers, dispatches notification & audit entry.
  - *Source*: `apps/accounts/views.py`, `views_super_admin.py`
- **F-11 Bulk CSV Student Import (`/admin/authorized-students/import/`)**: Parses CSV text/file, skips header/duplicates cleanly, authorizes students + allocates initial beds, returns `{ created_count, updated_count, skipped_count, errors }`.
  - *Source*: `apps/accounts/views.py`, `AdminAuthorizedStudentsPage.jsx`
- **F-12 Admin Warden Roster CRUD & Bulk CSV Import (`/admin/authorized-wardens/`, `/import/`, `/:id/unassign-hostel/`)**: Pre-authorizes Wardens / Chief Wardens, enforces **Single Warden per Hostel** exclusivity rule across hostels, syncs active `WardenProfile`, allows single-hostel unassignment.
  - *Source*: `apps/accounts/views.py`, `hostels/services.py`, `AdminAuthorizedWardensPage.jsx`
- **F-13 Super Admin Centralized Identity Registry (`/super-admin/authorized-identities/*`)**: Unified identity registry (`STUDENT`, `WARDEN`, `CHIEF_WARDEN`, `HOSTEL_ADMIN`, `DEAN`) with dedicated creation routes (`/students/`, `/wardens/`, `/admins/`), CSV multipart upload (`/import-csv/`), OTP invitation resend (`/:id/resend-invitation/`), single-warden & room occupancy checks, suspend / reactivate / revoke lifecycle (`/super-admin/accounts/:id/{suspend,reactivate,revoke}/`) incrementing `session_version` on suspension/revocation, plus Super Admin metrics & audit logs.
  - *Source*: `apps/accounts/views_super_admin.py`, `SuperAdminDashboard.jsx`, `SuperAdminUsersPage.jsx`, `SuperAdminAdd*Page.jsx`, `SuperAdminAuditPage.jsx`

### Module C: Hostels, Blocks, Rooms, Beds & Occupancy
- **F-14 Hostel Infrastructure CRUD (`/hostels/`, `/blocks/`, `/rooms/`, `/beds/`)**: Full CRUD for hostels (`BOYS`/`GIRLS` category, total floors), blocks, rooms (capacity 1-6, floor, `SINGLE`/`DOUBLE`/`TRIPLE`/`QUAD`, maintenance toggle `is_active`, exchange toggle `is_available_for_exchange`), and individual beds (auto-created `'A','B','C',...` when room created or capacity expanded).
  - *Source*: `apps/hostels/views.py`, `serializers.py`, `AdminHostelsRoomsPage.jsx`, `WardenRoomsPage.jsx`, `WardenOccupancyPage.jsx`, `BedMatrixPage.jsx`
- **F-15 Live Room & Bed Occupancy Guard (`GET /rooms/check-occupancy/`)**: Checks exact room capacity, current occupants, available bed letters, target bed occupant name/regNo, returning warning metadata before admin assigns a student.
  - *Source*: `apps/hostels/views.py`, `AdminAuthorizedStudentsPage.jsx`, `SuperAdminAddStudentPage.jsx`, `SuperAdminUsersPage.jsx`
- **F-16 Single-Warden-Per-Hostel Availability Check (`GET /hostels/check-warden/`)**: Validates whether target hostel(s) already have an assigned warden before provisioning or scope editing.
  - *Source*: `apps/hostels/views.py`, `AdminQuickAuthModals.jsx`
- **F-17 Admin Room Inventory Reset (`POST /rooms/reset_inventory/`)**: Admin-only transactional reset deactivating allocations and clearing rooms/beds with audit log.
  - *Source*: `apps/hostels/views.py`, `AdminHostelsRoomsPage.jsx`
- **F-18 Student Allocation & Vacant Beds (`/allocations/me/`, `/allocations/my-allocation/`, `/allocations/`, `/allocations/deallocate/`, `/beds/vacant/`)**: Returns current student's active allocation + rich nested bed/room/block/hostel details (`hostel_code`, `hostel_name`, `block_name`, `room_number`, `bed_number`, `room_type`, `floor`, `current_occupancy`, `capacity`, `bed_label`), campus/warden-scoped occupancy list, and vacant beds for direct request allocation.
  - *Source*: `apps/hostels/views.py`, `StudentDashboard.jsx`, `StudentInfoModals.jsx`, `WardenApprovalQueuePage.jsx`

### Module D: Policy Engine & Simulation
- **F-19 Policy Governance & Audit History (`/policies/`, `/admin/policies/`, `/:id/history/`)**: Configurable `PolicyRule` catalog (`EXCHANGE_COOLING_OFF_DAYS`, `REQUIRE_FEE_CLEARANCE`, `BLOCK_DISCIPLINARY_HOLD`, `MAX_CYCLE_LENGTH`, `PROPOSAL_EXPIRY_HOURS`, `REQUIRE_WARDEN_APPROVAL`, `ALLOW_CROSS_HOSTEL_SWAP`, `ENFORCE_GENDER_RESTRICTION`) with typed validation (`INT`/`BOOL`/`STR`), mandatory `change_reason`, and `PolicyChangeLog` revision tracking.
  - *Source*: `apps/policies/models.py`, `services.py`, `views.py`, `AdminPoliciesPage.jsx`, `WardenPoliciesPage.jsx`
- **F-20 Policy Validation & Impact Simulator (`POST /policies/simulate/`)**: Dry-run simulator evaluating how changing a policy parameter (`EXCHANGE_COOLING_OFF_DAYS`, `MAX_CYCLE_LENGTH`, etc.) affects currently open exchange requests (e.g., how many currently open requests would fail under stricter cooling-off).
  - *Source*: `apps/policies/views.py`, `services.py`, `AdminPoliciesPage.jsx`

### Module E: Student Exchange Requests
- **F-21 Student Eligibility Check (`GET /exchange-requests/check-eligibility/`)**: Evaluates student active allocation, cooling-off window (`allocated_at + cooling_off_days <= now`), `fee_clearance`, `has_disciplinary_hold`, returning `{ eligible: bool, errors: [...] }`.
  - *Source*: `apps/exchange_requests/views.py`, `policies/services.py`, `StudentDashboard.jsx`
- **F-22 Create, View & Withdraw Exchange Request (`GET|POST /exchange-requests/`, `POST /:id/withdraw/`)**: Enforces one active (`OPEN`/`MATCHED`) request per student, verifies desired hostel gender category matches student's hostel/gender, stores `preferred_hostel`, `preferred_floor`, `preferred_bed`, `reason`, checks floor occupancy warnings (`floor_warning`), allows withdrawal (cancelling linked `PENDING_ACCEPTANCE` proposals & unlocking other cycle participants cleanly).
  - *Source*: `apps/exchange_requests/views.py`, `serializers.py`, `StudentDashboard.jsx`, `StudentRequestsPage.jsx`, `StudentCreateRequestModal.jsx`
- **F-23 Browse Eligible Rooms (`GET /exchange-requests/browse/`)**: Lists occupied & exchange-available rooms filtered by student gender/category and search/block parameters.
  - *Source*: `apps/exchange_requests/views.py`, `StudentBrowseRoomsModal.jsx`
- **F-24 Warden Direct Vacant-Bed Approve & Reject (`POST /exchange-requests/:id/{approve,reject}/`)**: Enables wardens to directly assign a vacant bed in an eligible active room (`hostel_category` isolation enforced!) to an `OPEN` student request, atomically swapping beds, updating `ExchangeRequest` -> `COMPLETED`, creating `Approval` + `TransferRecord` + `AuditEntry`, and notifying student.
  - *Source*: `apps/exchange_requests/views.py`, `WardenDashboard.jsx`, `WardenApprovalQueuePage.jsx`, `WardenDashboardModals.jsx`
- **F-25 Admin Request Assignment & Internal Notes (`POST /exchange-requests/:id/{assign,review-note}/`)**: Allows Hostel Admin to assign requests to wardens with notes and append internal supervisory notes.
  - *Source*: `apps/exchange_requests/views.py`, `AdminRequestsPage.jsx`

### Module F: Graph Matching Engine & Multi-Party Proposals
- **F-26 Directed Graph DFS Cycle Matching (`GET /matching/preview/`, `POST /matching/run/`)**: Builds directed compatibility graph `G=(V,E)` over eligible `OPEN` requests (gender/category compatibility, policy clearance, target hostel match + wildcard). Executes bounded DFS `2..max_length` (default `5`), deduplicates cycles via lexicographically smallest node rotation canonical key, ensures disjoint allocation when materializing proposals, marks participating requests `MATCHED`, creates `ExchangeProposal` + `ProposalParticipant` legs with configurable expiry hours, and notifies participants.
  - *Source*: `apps/matching/engine.py`, `views.py`, `AdminMatchingPage.jsx`, `AdminDashboard.jsx`
- **F-27 Proposal Lifecycle & Unanimous Consent (`/proposals/`, `/proposals/pending-count/`, `POST /proposals/:id/respond/`)**: Role-scoped proposal listing, unread/pending response badge counter, participant accept/decline action: if any participant declines -> proposal `REJECTED` and all non-declining participants' requests return to `OPEN`; if all accept -> proposal transitions `PENDING_ACCEPTANCE` -> `PENDING_APPROVAL` and wardens are notified.
  - *Source*: `apps/proposals/services.py`, `views.py`, `StudentProposalsPage.jsx`, `WardenProposalsPage.jsx`, `AdminProposalsPage.jsx`

### Module G: Two-Phase Atomic Approval, Transfers & Certificates
- **F-28 Two-Phase Atomic Swap Execution (`/approvals/queue/`, `POST /approvals/:id/{approve,reject}/`, `/approval-records/`)**: Warden/Chief Warden/Hostel Admin/Super Admin approves ready proposals (`PENDING_APPROVAL`), enforcing warden hostel scope (`is_warden` can only approve proposals touching their assigned hostel; Chief Warden/Admin campus-wide). Acquires execution lock + MongoDB transaction, re-verifies all policies & active bed allocations at execution time, performs Phase 1 deallocation + Phase 2 allocation across the entire cycle, finalizes `ExchangeProposal` -> `APPROVED`, `ExchangeRequest` -> `COMPLETED`, creates `Approval` + N `TransferRecord` rows + `AuditEntry` + notifications. Any failure triggers atomic rollback & request unlocking.
  - *Source*: `apps/approvals/services.py`, `views.py`, `WardenApprovalQueuePage.jsx`, `WardenHistoryPage.jsx`
- **F-29 Transfer Ledger, PDF Transfer Letter & CSV Export (`/transfers/`, `GET /transfers/:id/letter/`, `GET /transfers/export-csv/`)**: Immutable `TransferRecord` ledger scoped by student (own) or warden (assigned hostel) or admin/executive (campus-wide); generates official downloadable PDF transfer authorization letter (`attachment; filename="transfer_letter_<id>.pdf"`) and CSV ledger export.
  - *Source*: `apps/transfers/views.py`, `models.py`, `TransfersPage.jsx`, `StudentHistoryPage.jsx`

### Module H: Audit, Notifications, Analytics, Integrations & Automation
- **F-30 Tamper-Evident Audit Trail (`/audit-logs/`, `/admin/audit-logs/`, `/super-admin/audit-logs/`)**: Chronological append-only ledger capturing `actor`, `actor_email`, `action`, `target_type`, `target_id`, `description`, `metadata`, `ip_address`, `user_agent` with action/search filtering.
  - *Source*: `apps/audit/*`, `AdminAuditPage.jsx`, `SuperAdminAuditPage.jsx`
- **F-31 In-App & Email Notifications (`/notifications/`, `/:id/read/`, `/read-all/`, `/unread-count/`)**: Persistent notification inbox + polling bell counter + header popover + email alerts for proposal matches, approvals, rejections, and expiries.
  - *Source*: `apps/notifications/*`, `NotificationsPopover.jsx`, `WardenNotificationsPage.jsx`
- **F-32 Executive Analytics, Trends & Exports (`/admin/analytics/`, `/trend/`, `/reports/`, `/reports/export-csv/`)**: Real-time counts (requests by status, proposals by cycle length, transfers, hostel occupancy stats, 6-month historical transfer trend, JSON structured report, and downloadable CSV summary report).
  - *Source*: `apps/analytics/views.py`, `AnalyticsPage.jsx`, `DeanDashboard.jsx`, `ChiefWardenDashboard.jsx`, `AdminReportsPage.jsx`, `WardenReportsPage.jsx`
- **F-33 Institutional Integrations & Diagnostics (`/admin/integrations/{status,p03/sync,email/test,sync/trigger,logs}/`)**: P03 occupancy reconciliation & ERP roster sync adapters supporting Mock Mode (`INTEGRATION_MOCK_MODE=true`) and HTTP Live Mode, plus email SMTP health check diagnostics and live integration logs.
  - *Source*: `apps/integrations/*`, `AdminIntegrationsPage.jsx`
- **F-34 Background Expiry & Reminder Jobs**: Periodic jobs expiring stale `ExchangeProposal` records past `expires_at` (releasing requests back to `OPEN`), expiring stale `OPEN` requests past `expires_at`, and dispatching `PENDING_APPROVAL` reminders to wardens.
  - *Source*: `apps/exchange_requests/tasks.py`, `config/celery.py`
- **F-35 Health Checks & Interactive Walkthrough (`/api/health/`, `/healthz/`, `/demo`, `/`, `/login`)**: Health probe verifying server + DB connectivity; preserved public Landing page, Demo Persona Switcher (`DemoSwitcherModal`), and Interactive 4-Party Cycle Visualizer (`InteractiveDemo.jsx`, `CycleGraphVisualizer.jsx`).
  - *Source*: `config/urls.py`, `LandingPage.jsx`, `InteractiveDemo.jsx`

---

## 2. Feature Traceability Matrix

| Feature ID | Feature Name | Original Django Source | Original React Component(s) | Target MERN Location | Status | Verified Tests |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| F-01 | Institutional Login & Account Guard | `apps/accounts/views.py` (`LoginView`) | `LoginPage.jsx`, `AuthContext.jsx` | `controllers/auth.controller.js`, `services/auth.service.js`, `models/User.js` | Verified (Automated) | `tests/authAndOtp.test.js`, `tests/models.test.js` |
| F-02 | JWT Refresh & Blacklist Rotation | `config/settings.py`, `urls.py` | `services/api.js` | `controllers/auth.controller.js`, `models/BlacklistedToken.js` | Verified (Automated) | `tests/authAndOtp.test.js` |
| F-03 | Profile, Session, Logout, Password Change | `apps/accounts/views.py` | `AuthContext.jsx`, `WardenProfilePage.jsx` | `controllers/auth.controller.js`, `middleware/auth.js` | Verified (Automated) | `tests/authAndOtp.test.js` |
| F-04 | Centralized Account Activation (3-Step OTP) | `apps/accounts/views_activation.py`, `otp.py` | `ActivateAccountPage.jsx`, `VerifyOtpPage.jsx`, `SetPasswordPage.jsx` | `controllers/activation.controller.js`, `services/otp.service.js` | Verified (Automated) | `tests/authAndOtp.test.js` |
| F-05 | Legacy Student OTP Signup | `apps/accounts/views.py` | `StudentRegisterModal.jsx` | `controllers/signup.controller.js` | Verified (Automated) | `tests/authAndOtp.test.js` |
| F-06 | Legacy Warden OTP Signup | `apps/accounts/views.py` | `WardenRegisterModal.jsx` | `controllers/signup.controller.js` | Verified (Automated) | `tests/authAndOtp.test.js` |
| F-07 | OTP & Legacy Password Reset | `apps/accounts/views.py` | `ForgotPasswordModal.jsx` | `controllers/passwordReset.controller.js` | Verified (Automated) | `tests/authAndOtp.test.js` |
| F-08 | Compatibility `/auth/register/` Endpoint | `apps/accounts/views.py` | API compatibility | `controllers/signup.controller.js` | Verified (Automated) | `tests/authAndOtp.test.js` |
| F-09 | Admin Authorized Students CRUD & Auto Bed Sync | `apps/accounts/views.py`, `hostels/services.py` | `AdminAuthorizedStudentsPage.jsx` | `controllers/adminRoster.controller.js`, `services/allocationSync.service.js` | Verified (Automated) | `tests/adminAndSuperAdmin.test.js` |
| F-10 | Student Room Deallocation | `apps/accounts/views.py`, `views_super_admin.py` | `AdminAuthorizedStudentsPage.jsx`, `SuperAdminUsersPage.jsx` | `services/allocationSync.service.js` | Verified (Automated) | `tests/adminAndSuperAdmin.test.js` |
| F-11 | Bulk Student CSV Import | `apps/accounts/views.py` | `AdminAuthorizedStudentsPage.jsx` | `controllers/adminRoster.controller.js` | Verified (Automated) | `tests/adminAndSuperAdmin.test.js` |
| F-12 | Admin Authorized Wardens CRUD & Unassign Hostel | `apps/accounts/views.py`, `hostels/services.py` | `AdminAuthorizedWardensPage.jsx` | `controllers/adminRoster.controller.js`, `services/wardenSync.service.js` | Verified (Automated) | `tests/adminAndSuperAdmin.test.js` |
| F-13 | Super Admin Identity Registry & Governance | `apps/accounts/views_super_admin.py` | `SuperAdmin*.jsx` | `controllers/superAdmin.controller.js`, `validators/governance.validator.js` | Verified (Automated) | `tests/adminAndSuperAdmin.test.js` |
| F-14 | Hostel / Block / Room / Bed CRUD | `apps/hostels/views.py` | `AdminHostelsRoomsPage.jsx`, `WardenRoomsPage.jsx`, `BedMatrixPage.jsx` | `controllers/hostel.controller.js` | Verified (Automated) | `tests/hostelsAndSecurityHardening.test.js` |
| F-15 | Room & Bed Live Occupancy Check | `apps/hostels/views.py` | `AdminAuthorizedStudentsPage.jsx`, `SuperAdmin*` | `controllers/hostel.controller.js` | Verified (Automated) | `tests/hostelsAndSecurityHardening.test.js` |
| F-16 | Single-Warden-Per-Hostel Availability Check | `apps/hostels/views.py` | `AdminQuickAuthModals.jsx`, `SuperAdmin*` | `controllers/hostel.controller.js`, `services/wardenSync.service.js` | Verified (Automated) | `tests/hostelsAndSecurityHardening.test.js`, `tests/adminAndSuperAdmin.test.js` |
| F-17 | Admin Room Inventory Reset | `apps/hostels/views.py` | `AdminHostelsRoomsPage.jsx` | `controllers/hostel.controller.js` | Verified (Automated) | `tests/hostelsAndSecurityHardening.test.js` |
| F-18 | My Allocation & Vacant Beds API | `apps/hostels/views.py` | `StudentDashboard.jsx`, `WardenApprovalQueuePage.jsx` | `controllers/hostel.controller.js` | Verified (Automated) | `tests/atomicApprovalAndTransfers.test.js`, `tests/policiesAndRequests.test.js` |
| F-19 | Policy Rules CRUD & History Audit | `apps/policies/views.py` | `AdminPoliciesPage.jsx`, `WardenPoliciesPage.jsx` | `controllers/policy.controller.js`, `services/policy.service.js` | Verified (Automated) | `tests/policiesAndRequests.test.js` |
| F-20 | Policy Change Impact Simulator | `apps/policies/views.py`, `services.py` | `AdminPoliciesPage.jsx` | `services/policy.service.js` | Verified (Automated) | `tests/policiesAndRequests.test.js` |
| F-21 | Student Eligibility Check | `apps/exchange_requests/views.py`, `policies/services.py` | `StudentDashboard.jsx` | `services/policy.service.js` | Verified (Automated) | `tests/policiesAndRequests.test.js` |
| F-22 | Exchange Request CRUD, Withdraw, Floor Warning | `apps/exchange_requests/views.py` | `StudentRequestsPage.jsx`, `StudentCreateRequestModal.jsx` | `controllers/exchangeRequest.controller.js` | Verified (Automated) | `tests/policiesAndRequests.test.js` + `frontend/src/__tests__/core.test.jsx` |
| F-23 | Browse Eligible Rooms | `apps/exchange_requests/views.py` | `StudentBrowseRoomsModal.jsx` | `controllers/exchangeRequest.controller.js` | Verified (Automated) | `tests/policiesAndRequests.test.js` |
| F-24 | Warden Direct Vacant Bed Approve / Reject | `apps/exchange_requests/views.py` | `WardenDashboard.jsx`, `WardenApprovalQueuePage.jsx` | `services/approval.service.js` | Verified (Automated) | `tests/atomicApprovalAndTransfers.test.js` |
| F-25 | Admin Request Assignment & Review Notes | `apps/exchange_requests/views.py` | `AdminRequestsPage.jsx` | `controllers/exchangeRequest.controller.js` | Verified (Automated) | `tests/policiesAndRequests.test.js` |
| F-26 | Graph DFS Cycle Detection (`2..k`) | `apps/matching/engine.py`, `views.py` | `AdminMatchingPage.jsx`, `AdminDashboard.jsx` | `services/matching.service.js`, `controllers/matching.controller.js` | Verified (Automated) | `tests/matchingAndProposals.test.js` |
| F-27 | Proposal Lifecycle & Unanimous Consent | `apps/proposals/services.py`, `views.py` | `StudentProposalsPage.jsx`, `WardenProposalsPage.jsx` | `services/proposal.service.js`, `controllers/proposal.controller.js` | Verified (Automated) | `tests/matchingAndProposals.test.js` |
| F-28 | Two-Phase Atomic Swap Execution & Locks | `apps/approvals/services.py`, `views.py` | `WardenApprovalQueuePage.jsx`, `WardenHistoryPage.jsx` | `services/approval.service.js`, `controllers/approval.controller.js` | Verified (Automated) | `tests/atomicApprovalAndTransfers.test.js`, `tests/concurrencyAndJobs.test.js` |
| F-29 | Transfer Ledger, PDF Letter & CSV Export | `apps/transfers/views.py` | `TransfersPage.jsx`, `StudentHistoryPage.jsx` | `controllers/transfer.controller.js`, `services/pdf.service.js`, `frontend/src/services/api.js` | Verified (Automated) | `tests/atomicApprovalAndTransfers.test.js` |
| F-30 | Tamper-Evident Audit Ledger | `apps/audit/*` | `AdminAuditPage.jsx`, `SuperAdminAuditPage.jsx` | `services/audit.service.js`, `controllers/audit.controller.js` | Verified (Automated) | `tests/hostelsAndSecurityHardening.test.js`, `tests/adminAndSuperAdmin.test.js` |
| F-31 | Notifications & Unread Counter | `apps/notifications/*` | `NotificationsPopover.jsx`, `WardenNotificationsPage.jsx` | `services/notification.service.js`, `controllers/notification.controller.js` | Verified (Automated) | `tests/hostelsAndSecurityHardening.test.js` |
| F-32 | Analytics, Trends & CSV/JSON Reports | `apps/analytics/views.py` | `AnalyticsPage.jsx`, `DeanDashboard.jsx`, `AdminReportsPage.jsx`, `WardenReportsPage.jsx` | `controllers/analytics.controller.js` | Verified (Automated) | `tests/concurrencyAndJobs.test.js` |
| F-33 | P03 / ERP / Email Integrations | `apps/integrations/*` | `AdminIntegrationsPage.jsx` | `services/integration.service.js`, `controllers/integration.controller.js` | Verified (Automated) | `tests/concurrencyAndJobs.test.js` |
| F-34 | Scheduled Expiry & Reminder Jobs | `apps/exchange_requests/tasks.py` | N/A (background) | `jobs/exchangeJobs.js` | Verified (Automated) | `tests/concurrencyAndJobs.test.js` |
| F-35 | Health Probe & Interactive Frontend Showcase | `config/urls.py` | `LandingPage.jsx`, `InteractiveDemo.jsx` | `routes/health.routes.js`, preserved SPA | Verified (Automated) | `tests/health.test.js` + `frontend/src/__tests__/core.test.jsx` |
