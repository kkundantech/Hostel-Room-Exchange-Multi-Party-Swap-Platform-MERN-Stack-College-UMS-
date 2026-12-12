# Django to MERN Architecture & Component Mapping

This guide specifies how every Django/DRF architectural layer in the original repository (`kkundantech/Hostel-Room-Swap`) maps cleanly into the modular Node.js + Express + Mongoose backend in `hostel-room-sharing-mern/backend/`.

---

## 1. Framework & Middleware Mapping

| Django Component | Location in Source | MERN Equivalent | Location in Target |
| :--- | :--- | :--- | :--- |
| Django Core Settings & Env | `backend/config/settings.py` | Validated Env Config + Express App | `backend/src/config/env.js`, `backend/src/app.js` |
| URL Dispatcher | `backend/config/urls.py` + `apps/*/urls.py` | Express Modular Routers | `backend/src/routes/index.js` + `backend/src/routes/*.routes.js` |
| `corsheaders.middleware.CorsMiddleware` | `settings.py` | Strict `cors` origin allowlist middleware | `backend/src/config/cors.js` |
| Security Headers (`X_FRAME_OPTIONS`, HSTS) | `settings.py` | `helmet` configured securely (allowing SPA assets) | `backend/src/app.js` |
| DRF `AnonRateThrottle` / `UserRateThrottle` | `settings.py` + `apps/accounts/otp.py` | `express-rate-limit` (global API, strict login/OTP, upload/report limiters) | `backend/src/middleware/rateLimiter.js` |
| `custom_exception_handler` | `apps/accounts/exception_handler.py` | Centralized `errorHandler` emitting consistent JSON & field error shapes | `backend/src/middleware/errorHandler.js` |
| SQL ORM Atomic Transactions | `@transaction.atomic` + `select_for_update(nowait=True)` | Mongoose `ClientSession.withTransaction` + atomic conditional `execution_lock` | `backend/src/services/approval.service.js` |
| Celery + `django-celery-beat` | `config/celery.py`, `apps/exchange_requests/tasks.py` | `node-cron` scheduled jobs (`NODE_ENV !== 'test'`) | `backend/src/jobs/exchangeJobs.js` |
| ReportLab PDF Generator | `apps/transfers/views.py` | `pdfkit` streaming Buffer PDF generator | `backend/src/services/pdf.service.js` |
| Django SMTP / Brevo / Resend Dispatch | `apps/accounts/otp.py` | `nodemailer` SMTP + HTTPS `fetch` (Brevo/Resend), no hardcoded secrets | `backend/src/services/email.service.js` |
| Django Management Commands | `apps/*/management/commands/*.py` | Standalone Node.js CLI scripts (`npm run seed`, etc.) | `backend/src/scripts/*.js` |

---

## 2. Authentication & Permissions Mapping

### Authentication Mechanism
Original Django uses `InstitutionActiveJWTAuthentication` (`apps/accounts/authentication.py`), extending SimpleJWT with **real-time database revocation**:
1. Extract `Bearer <token>` from `Authorization` header (and in MERN optionally fallback cleanly to `access_token` cookie on download routes if enabled, or use authenticated Axios blobs from React).
2. Verify signature (`HS256` with `JWT_ACCESS_SECRET`) and expiration (`ACCESS_TOKEN_TTL = 12h`, `REFRESH_TOKEN_TTL = 7d`).
3. Lookup `User` in MongoDB by `payload.user_id`.
4. Reject if:
   - `user.is_active === false`
   - `user.account_status !== 'ACTIVE'`
   - `Number(payload.session_version) !== Number(user.session_version)` (instant token revocation when Super Admin suspends/revokes user, user logs out, or user resets password!)

### Permissions Mapping (`apps/accounts/permissions.py`)
| Django Permission Class | Rules Enforced | Express Middleware |
| :--- | :--- | :--- |
| `IsAuthenticatedActiveUser` | Valid JWT + `is_active` + `account_status === 'ACTIVE'` | `authenticate` |
| `IsStudent` | Authenticated + `role === 'STUDENT'` | `authenticate, requireRoles('STUDENT')` |
| `IsWarden` | Authenticated + `role in ['WARDEN', 'CHIEF_WARDEN']` | `authenticate, requireRoles('WARDEN', 'CHIEF_WARDEN')` |
| `IsChiefWarden` | Authenticated + `role === 'CHIEF_WARDEN'` | `authenticate, requireRoles('CHIEF_WARDEN')` |
| `IsHostelAdmin` | Authenticated + `role in ['HOSTEL_ADMIN', 'SUPER_ADMIN']` | `authenticate, requireRoles('HOSTEL_ADMIN', 'SUPER_ADMIN')` |
| `IsDean` | Authenticated + `role === 'DEAN'` | `authenticate, requireRoles('DEAN')` |
| `IsSuperAdmin` | Authenticated + `role === 'SUPER_ADMIN'` | `authenticate, requireRoles('SUPER_ADMIN')` |
| `IsExecutiveOrAdmin` | Authenticated + `role in ['HOSTEL_ADMIN', 'CHIEF_WARDEN', 'DEAN', 'SUPER_ADMIN']` | `authenticate, requireRoles('HOSTEL_ADMIN', 'CHIEF_WARDEN', 'DEAN', 'SUPER_ADMIN')` |
| `IsAdminOrWarden` | Authenticated + `role in ['WARDEN', 'CHIEF_WARDEN', 'HOSTEL_ADMIN', 'DEAN', 'SUPER_ADMIN']` | `authenticate, requireRoles('WARDEN', 'CHIEF_WARDEN', 'HOSTEL_ADMIN', 'DEAN', 'SUPER_ADMIN')` |

---

## 3. Views-to-Controllers & Serializers-to-Validators Mapping

### Serializer Response Normalization Rules
Because React components depend on specific DRF shapes and nested serializers, Express response formatters will guarantee **100% contract compatibility**:
1. **IDs & Dates**: Every document converted via `.toJSON()` maps `_id.toString()` -> `id`, removes `_id` & `__v`, and uses ISO-8601 timestamps (`created_at`, `updated_at`).
2. **Error Format**: Every `4xx` response includes `{ success: false, status_code, detail, error: detail, ...fieldErrors, errors }` so `err.response?.data?.detail`, `err.response?.data?.error`, `err.response?.data?.non_field_errors?.[0]`, and `err.response?.data?.[field]?.[0]` all display cleanly in existing modals/forms.
3. **Pagination Envelope**: Endpoints implemented as DRF `ModelViewSet` list endpoints (`hostels`, `blocks`, `rooms`, `beds`, `allocations`, `exchange-requests`, `proposals`, `approval-records`, `transfers`, `audit-logs`, `notifications`, `policies`, `admin/authorized-students`, `admin/authorized-wardens`, `super-admin/authorized-identities`, `super-admin/audit-logs`) return `{ count, next, previous, results }` (page size default `20`, configurable via `?page_size=` or `?page=`—note we should also verify whether React expects all items or first 20 when >20 exist; we will support `page`/`page_size` up to `200` and preserve DRF `PAGE_SIZE=20` or inspect React pagination behavior carefully!).
4. **Known Frontend vs. Django Field Alignment Fixes** (handled natively in MERN serializers so existing React works out of the box):
   - **`RoomAllocationSerializer` (`/allocations/me/`)**: Populate nested `bed` object with `{ id, hostel_code, hostel_name, block_name, room_number, bed_number, room_type, floor, current_occupancy, capacity }` alongside `bed_label`, `hostel_name`, `block_name`, `room_number`, `student`.
   - **`TransferRecordSerializer` (`/transfers/`)**: Include BOTH `old_bed_label`/`new_bed_label` AND `from_bed_label`/`to_bed_label` (plus `proposal: { id, reference_code, cycle_length }` summary object and nested `student.student_profile.roll_number`).
   - **`Analytics` (`/admin/analytics/`, `/admin/reports/`)**: Include both `summary` AND `summary_metrics`; include both `cycle_length` AND `length` in `by_cycle_length` items; expose top-level `approved_count`, `rejected_count`, `total_transfers`, `campus_occupancy_rate`, and `hostel_stats` cleanly.
   - **`Matching` (`/matching/run/`)**: Expose top-level `cycles_found` alongside nested `metrics.cycles_found` and `proposals_created`.

---

## 4. App-by-App Module Mapping

| Django App | Original Service / View Files | Target MERN Services & Controllers |
| :--- | :--- | :--- |
| `accounts` | `views.py`, `views_activation.py`, `views_super_admin.py`, `otp.py`, `authentication.py`, `permissions.py` | `services/{auth,otp,email,rosterSync}.service.js`; `controllers/{auth,activation,signup,passwordReset,adminRoster,superAdmin}.controller.js` |
| `hostels` | `views.py`, `services.py` | `services/{hostel,allocationSync}.service.js`; `controllers/{hostel,allocation}.controller.js` |
| `policies` | `views.py`, `services.py` | `services/policy.service.js`; `controllers/policy.controller.js` |
| `exchange_requests` | `views.py`, `tasks.py`, `serializers.py` | `services/exchangeRequest.service.js`; `controllers/exchangeRequest.controller.js`; `jobs/exchangeJobs.js` |
| `matching` | `engine.py`, `views.py` | `services/matching.service.js`; `controllers/matching.controller.js` |
| `proposals` | `services.py`, `views.py` | `services/proposal.service.js`; `controllers/proposal.controller.js` |
| `approvals` | `services.py`, `views.py` | `services/approval.service.js`; `controllers/approval.controller.js` |
| `transfers` | `views.py`, `serializers.py` | `services/transfer.service.js`, `services/pdf.service.js`; `controllers/transfer.controller.js` |
| `audit` | `services.py`, `views.py` | `services/audit.service.js`; `controllers/audit.controller.js` |
| `notifications` | `services.py`, `views.py` | `services/notification.service.js`; `controllers/notification.controller.js` |
| `analytics` | `views.py` | `services/analytics.service.js`; `controllers/analytics.controller.js` |
| `integrations` | `adapters.py`, `views.py` | `services/integration.service.js`; `controllers/integration.controller.js` |
