# Complete API Endpoint Mapping (Django DRF -> Express.js)

> **Base URLs**: Primary API root is `/api/v1/` (with legacy `/api/` auth/account/health aliases preserved to maintain 100% compatibility with `frontend/src/services/api.js` and backend test contracts).

---

## 1. Authentication, Activation & Password Endpoints

| Method | Endpoint (+ Aliases) | Auth / Role | Request Body | Response Shape |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/login/` (`/api/auth/login/`) | Public | `{ identifier?, email?, registration_number?, username?, password, portal? }` | `{ access, refresh, user: { id, email, role, registration_number, ..., student_profile, warden_profile, assigned_hostels } }` |
| `POST` | `/api/v1/auth/token/refresh/` | Public | `{ refresh }` | `{ access, refresh? }` |
| `POST` | `/api/v1/auth/logout/` | Auth | `{ refresh? }` | `{ detail: 'Logged out successfully.' }` |
| `GET` | `/api/v1/auth/me/`, `/api/v1/auth/session/` | Auth | - | Serialized User object with profile & `assigned_hostels` |
| `POST` | `/api/v1/auth/password/change/` | Auth | `{ current_password, new_password, confirm_password }` | `{ detail: 'Password changed successfully.' }` |
| `POST` | `/api/v1/auth/register/` | Public | Registration payload | `{ user, access, refresh }` |
| `POST` | `/api/v1/activation/request-otp/` (+ `/auth/activation/...`, `/accounts/activation/...`) | Public (Rate-limited) | `{ institution_id, email }` | `{ detail, masked_email, role, expires_in_seconds, cooldown_seconds }` |
| `POST` | `/api/v1/activation/verify-otp/` | Public (Rate-limited) | `{ identifier, otp }` | `{ detail, verification_token, identifier, expires_in_seconds }` |
| `POST` | `/api/v1/activation/set-password/` | Public | `{ identifier, verification_token, password, confirm_password }` | `{ detail, role, institution_id, email }` |
| `POST` | `/api/v1/auth/student/signup/request-otp/` | Public | `{ registration_number, email, gender }` | `{ detail, email_hint, expires_in_seconds, cooldown_seconds }` |
| `POST` | `/api/v1/auth/student/signup/verify-otp/` | Public | `{ registration_number, otp }` | `{ detail, verification_token }` |
| `POST` | `/api/v1/auth/student/signup/complete/` | Public | `{ registration_number, verification_token, password, confirm_password }` | `{ detail, user, access, refresh, redirect_url }` |
| `POST` | `/api/v1/auth/warden/signup/request-otp/` | Public | `{ warden_id, email }` | `{ detail, email_hint, expires_in_seconds, cooldown_seconds }` |
| `POST` | `/api/v1/auth/warden/signup/verify-otp/` | Public | `{ warden_id, otp }` | `{ detail, verification_token }` |
| `POST` | `/api/v1/auth/warden/signup/complete/` | Public | `{ warden_id, verification_token, password, confirm_password }` | `{ detail, user, access, refresh, redirect_url }` |
| `POST` | `/api/v1/auth/password/request-reset/` | Public | `{ identifier }` | `{ detail, email_hint, expires_in_seconds }` |
| `POST` | `/api/v1/auth/password/verify-reset-otp/` | Public | `{ identifier, otp }` | `{ detail, verification_token }` |
| `POST` | `/api/v1/auth/password/reset/` | Public | `{ identifier, verification_token, new_password, confirm_password }` | `{ detail }` |
| `POST` | `/api/v1/auth/password/reset-link/` & `reset/confirm/` | Public | `{ email }` / `{ uid, token, new_password }` | Legacy compatibility password reset endpoints |

---

## 2. Admin Pre-Authorized Rosters & Super Admin Endpoints

| Method | Endpoint | Auth / Role | Purpose & Key Payloads |
| :--- | :--- | :--- | :--- |
| `GET, POST` | `/api/v1/admin/authorized-students/` | Admin / Warden (GET), Admin+ (POST) | List/search students (warden scoped to assigned hostels) or pre-authorize student + sync initial bed |
| `GET, PATCH, PUT, DELETE` | `/api/v1/admin/authorized-students/:id/` | Admin+ | Retrieve, update eligibility/status/initial bed, or remove pre-authorization |
| `POST` | `/api/v1/admin/authorized-students/:id/deallocate-room/` | Admin+ | Vacate student's active allocation & bed (`{ reason? }`) |
| `POST` | `/api/v1/admin/authorized-students/import/` | Admin+ | Bulk import `{ csv_text }` returning `{ created_count, updated_count, skipped_count, errors }` |
| `GET, POST` | `/api/v1/admin/authorized-wardens/` | Admin+ | List wardens or pre-authorize warden with `assigned_hostels` (single-warden guard) |
| `GET, PATCH, PUT, DELETE` | `/api/v1/admin/authorized-wardens/:id/` | Admin+ | Update hostel scope / authorization status or remove authorization |
| `POST` | `/api/v1/admin/authorized-wardens/:id/unassign-hostel/` | Admin+ | Remove one hostel (`{ hostel_code }` or `{ hostel_id }`) from warden scope |
| `POST` | `/api/v1/admin/authorized-wardens/import/` | Admin+ | Bulk import `{ csv_text }` wardens |
| `GET, POST` | `/api/v1/super-admin/authorized-identities/` (+ `/identities/`) | Super Admin | Unified registry CRUD across all roles |
| `GET, PATCH, PUT, DELETE` | `/api/v1/super-admin/authorized-identities/:id/` | Super Admin | Edit identity/initial bed/warden hostels or cascade-delete identity & linked User |
| `POST` | `/api/v1/super-admin/authorized-identities/students/` | Super Admin | Authorize student identity (`full_name`, `registration_number`, `email`, `eligibility_classification`, `initial_*`) |
| `POST` | `/api/v1/super-admin/authorized-identities/wardens/` | Super Admin | Authorize warden/chief-warden (`warden_id`, `full_name`, `email`, `assigned_hostel_ids`, `permissions`) |
| `POST` | `/api/v1/super-admin/authorized-identities/admins/` | Super Admin | Authorize `HOSTEL_ADMIN`/`DEAN` (`staff_id`, `full_name`, `email`, `role`, `permissions`) |
| `POST` | `/api/v1/super-admin/authorized-identities/:id/deallocate-room/` | Super Admin | Deallocate room from identity & User |
| `POST` | `/api/v1/super-admin/authorized-identities/:id/unassign-hostel/` | Super Admin | Unassign hostel from warden identity |
| `POST` | `/api/v1/super-admin/authorized-identities/:id/resend-invitation/` | Super Admin | Generate/send fresh activation OTP (omitting plaintext OTP in prod logs/API) |
| `POST` | `/api/v1/super-admin/authorized-identities/import-csv/` | Super Admin | Multipart `file` CSV upload for bulk student authorization |
| `POST` | `/api/v1/super-admin/accounts/:id/{suspend,reactivate,revoke}/` (+ `/users/:id/...`) | Super Admin | Account lifecycle governance; suspend/revoke increment `session_version` |
| `GET` | `/api/v1/super-admin/audit-logs/` | Super Admin | Filtered security audit ledger (`?action=&search=`) |
| `GET` | `/api/v1/super-admin/metrics/` | Super Admin | Aggregate counts across identities, active accounts, proposals, and logs |

---

## 3. Hostels, Blocks, Rooms, Beds & Allocations

| Method | Endpoint | Auth / Role | Purpose |
| :--- | :--- | :--- | :--- |
| `GET, POST, PATCH, PUT, DELETE` | `/api/v1/hostels/` (`/:id/`) | Auth (GET), Admin+ (write) | Manage hostels, nested `blocks` count, occupancy metrics, `assigned_wardens`, `assigned_warden_details` |
| `GET` | `/api/v1/hostels/check-warden/` | Admin / Super Admin | `?hostel_code=` / `?hostel_id=` — returns `{ assigned, assigned_warden_details }` |
| `GET, POST, PATCH, PUT, DELETE` | `/api/v1/blocks/` (`/:id/`) | Auth (GET), Admin+ (write) | Hostel block management |
| `GET, POST, PATCH, PUT, DELETE` | `/api/v1/rooms/` (`/:id/`) | Auth (GET), Admin+/Warden (PATCH active/exchange), Admin+ (create/delete) | Room CRUD + auto-bed generation + nested `beds` with `current_occupant` |
| `GET` | `/api/v1/rooms/check-occupancy/` | Admin / Super Admin | `?hostel_code=&room_number=&bed_number=` — capacity, free beds, `target_bed_occupied`, warnings |
| `POST` | `/api/v1/rooms/reset_inventory/` | Admin / Super Admin | Clears all room/bed inventory cleanly |
| `GET, POST, PATCH, PUT, DELETE` | `/api/v1/beds/` (`/:id/`), `GET /api/v1/beds/vacant/` | Auth / Admin+ / Warden | Bed CRUD; `/vacant/` returns available beds scoped by warden hostel or `?hostel_id=` |
| `GET` | `/api/v1/allocations/`, `/occupancy/` | Admin / Warden (scoped) / Student (own) | Current occupancy list |
| `GET` | `/api/v1/allocations/me/`, `/my-allocation/` | Auth (`STUDENT`) | Student's active allocation with nested `bed` metadata (`hostel_code`, `room_number`, `bed_number`, `current_occupancy`, `capacity`, etc.) |
| `POST` | `/api/v1/allocations/deallocate/` | Admin+ | Deallocate `{ allocation_id }` or `{ student_id }` |

---

## 4. Policies, Exchange Requests, Matching, Proposals, Approvals & Transfers

| Method | Endpoint | Auth / Role | Purpose |
| :--- | :--- | :--- | :--- |
| `GET, POST, PATCH, PUT` | `/api/v1/policies/` (+ `/admin/policies/`) | Auth (GET), Admin+ (write) | List/create/update `PolicyRule` with mandatory `change_reason` & `PolicyChangeLog` |
| `GET` | `/api/v1/policies/:id/history/` | Admin+ | Policy change log revision history |
| `POST` | `/api/v1/policies/simulate/` | Admin+ | Dry-run impact check `{ policy_key, proposed_value }` |
| `GET` | `/api/v1/exchange-requests/check-eligibility/`, `/validate_eligibility/` | Student | Returns `{ eligible, errors }` against active policies |
| `GET` | `/api/v1/exchange-requests/browse/` | Student | Browse gender-matched occupied exchange-eligible rooms |
| `GET, POST` | `/api/v1/exchange-requests/` (+ `/requests/`), `GET, DELETE /:id/` | Auth (scoped) | Student creates (`preferred_hostel`, `preferred_floor`, `preferred_bed`, `reason` -> emits optional `floor_warning`) or views requests |
| `POST` | `/api/v1/exchange-requests/:id/withdraw/` | Request Owner (Student) | Withdraw `OPEN` or `MATCHED` request (cancelling `PENDING_ACCEPTANCE` proposals & unlocking partners) |
| `GET` | `/api/v1/exchange-requests/:id/validate/` | Auth | Re-check eligibility of existing request |
| `POST` | `/api/v1/exchange-requests/:id/assign/` & `/review-note/` | Admin+ | Assign request to warden / append review note |
| `POST` | `/api/v1/exchange-requests/:id/approve/` & `/reject/` | Warden / Chief Warden / Admin | Direct vacant-bed atomic allocation (`{ target_bed_id, remarks }`) or rejection (`{ reason }`/`{ remarks }`) |
| `GET` | `/api/v1/matching/preview/` (`/matches/`) | Admin+ | Dry-run graph DFS preview returning candidate cycles without writing DB proposals |
| `POST` | `/api/v1/matching/run/` (`/matches/run/`) | Admin+ | `{ max_cycle_length? }` -> creates `ExchangeProposal`s, returns `{ status, cycles_found, proposals_created, metrics, proposals }` |
| `GET` | `/api/v1/proposals/` (`/:id/`), `GET /pending-count/` | Role-scoped | Student sees own cycles; Warden sees cycles touching assigned hostel; Admin sees all |
| `POST` | `/api/v1/proposals/:id/respond/` | Cycle Participant | `{ accepted: boolean, comments? }` -> unanimous accept moves to `PENDING_APPROVAL`; decline moves to `REJECTED` and restores `OPEN` |
| `GET` | `/api/v1/approvals/queue/` | Warden / Chief Warden / Admin | Proposals ready (`PENDING_APPROVAL`) scoped by warden hostel |
| `POST` | `/api/v1/approvals/:id/{approve,reject}/` | Warden / Chief Warden / Admin | `{ remarks }` -> Two-phase atomic cycle swap or rejection + rollback |
| `GET` | `/api/v1/approval-records/` | Warden / Chief Warden / Admin | Historical `Approval` decisions with `proposal_reference`, `approver_name`, `decided_at` |
| `GET` | `/api/v1/transfers/` | Role-scoped | Immutable `TransferRecord` ledger (student own, warden hostel, admin/exec all) |
| `GET` | `/api/v1/transfers/:id/letter/` | Transfer Student / Warden / Admin | Downloads generated PDF transfer authorization certificate |
| `GET` | `/api/v1/transfers/export-csv/` | Warden / Admin / Executive | Downloads CSV transfer history |

---

## 5. Notifications, Audit, Analytics, Integrations & Health

| Method | Endpoint | Auth / Role | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/notifications/`, `GET /unread-count/` | Auth (own) | List user's notifications / return `{ unread_count }` |
| `POST` | `/api/v1/notifications/:id/read/`, `POST /read-all/` | Auth (own) | Mark individual or all notifications read |
| `GET` | `/api/v1/audit-logs/` (+ `/admin/audit-logs/`) | Admin / Executive | Campus-wide audit trail |
| `GET` | `/api/v1/admin/analytics/`, `GET /trend/` | Warden / Admin / Executive | Live KPI counts, `by_cycle_length`, `hostel_stats`, 6-month trend |
| `POST, GET` | `/api/v1/admin/reports/`, `GET, POST /export-csv/` | Warden / Admin / Executive | Report preview JSON (`summary` + `summary_metrics`) & CSV download |
| `GET` | `/api/v1/admin/integrations/status/`, `/logs/` | Admin+ | Connector status & integration logs |
| `POST` | `/api/v1/admin/integrations/{p03/sync,email/test,sync/trigger}/` | Admin+ | Trigger P03 occupancy reconciliation, SMTP test dispatch, or ERP roster sync |
| `GET` | `/api/health/`, `/healthz/`, `/api/v1/health/` | Public | Returns `{ status: 'ok', service: 'HostelSwap MERN API', database: 'connected' }` |
