# HostelSwap — Original Project Analysis & MERN Target Architecture

> **Migration Scope**: Strict 1:1 backend & database migration from **Django 5.2 + DRF + PostgreSQL 16 + Redis/Celery** to **Node.js 22 + Express.js + MongoDB 8.2 + Mongoose**, preserving 100% of the existing **React 18.3 + Tailwind CSS 3.4** frontend UI, UX, workflows, and institutional business rules.

---

## 1. Executive Summary

**HostelSwap** is an institutional **Hostel Room Exchange & Multi-Party Swap Platform** tailored for university hostel administration (University Management System / UMS workflow). Instead of only supporting rare direct 2-student swaps or manual vacant-bed transfers, the platform uses a directed compatibility graph engine and bounded Depth-First Search (DFS) to detect closed circular rotation cycles of length **2 to 5 students** (`A -> B -> C -> D -> A`), collect unanimous student consent, enforce campus housing policies (cooling-off days, fee clearance, disciplinary holds, strict boys/girls hostel isolation), and execute multi-party room reallocations atomically under warden/admin supervision.

### Source vs. Target Repositories
| Role | GitHub Repository | Status |
| :--- | :--- | :--- |
| **Source (Read-Only Reference)** | `https://github.com/kkundantech/Hostel-Room-Swap.git` (`5c5c6ea`) | Never modified |
| **Destination (MERN Project)** | `https://github.com/kkundantech/Hostel-Room-Exchange-Multi-Party-Swap-Platform-MERN-Stack-College-UMS-.git` | Active MERN workspace |

---

## 2. Technology Stack Comparison

| Layer | Original Django Implementation | Target MERN Implementation |
| :--- | :--- | :--- |
| **Frontend UI** | React 18.3.1, Vite 8, Tailwind CSS 3.4, React Router 6, Recharts, Lucide React | **Preserved 100%** (React 18.3.1, Vite 8, Tailwind CSS 3.4, existing CSS/images/components) |
| **HTTP Client** | Axios (`frontend/src/services/api.js`) with JWT Bearer interceptors & refresh queue | **Preserved** (`VITE_API_BASE_URL` / `/api/v1` proxy, minimal fix for authenticated file downloads) |
| **Backend Runtime** | Python 3.12 + Django 5.2.3 + Django REST Framework 3.16 | Node.js 22.x LTS + Express.js 4.x |
| **Authentication** | `djangorestframework-simplejwt` (`HS256`, 12h access / 7d refresh, blacklist/rotation) + custom `InstitutionActiveJWTAuthentication` | `jsonwebtoken` (`HS256`, short-lived access + rotating/revokable refresh tokens) + `bcryptjs` + DB `session_version` & `account_status` check |
| **Database** | PostgreSQL 16 (`psycopg2-binary`) with SQLite test fallback | MongoDB 8.2 + Mongoose ODM (`rs0` single-node/multi-node replica set for ACID multi-document transactions) |
| **Background Jobs** | Celery 5.4 + Redis 7 + `django-celery-beat` | In-process `node-cron` scheduler (disabled automatically during unit tests) + synchronous fallback |
| **PDF & CSV Generation** | ReportLab (`SimpleDocTemplate`, `Table`) + Python `csv` | `pdfkit` / PDFKit structured tables + native Node CSV serializer |
| **Email & Integrations** | Django SMTP / Brevo HTTP / Resend HTTP (`apps/accounts/otp.py`) + P03/ERP adapters | `nodemailer` SMTP + Brevo/Resend HTTPS `fetch` + P03/ERP mock/HTTP adapters |
| **Security Controls** | DRF permissions, CORS headers, SimpleJWT checks | `helmet`, strict `cors` allowlist, `express-rate-limit`, `zod` strict validation, custom NoSQL `$` sanitizer, centralized safe error handler |
| **Testing** | `pytest-django` (12 backend suites) + `vitest` (`core.test.jsx`) | `vitest` + `supertest` (10 backend suites / 30 integration, concurrency, migration & security tests) + `vitest` + ESLint + React Testing Library |

---

## 3. Original Django Source Directory Structure (`Hostel-Room-Swap`)

```text
Hostel-Room-Swap/
├── backend/
│   ├── config/                     # settings.py, urls.py, celery.py, wsgi.py, asgi.py
│   ├── apps/
│   │   ├── accounts/               # User, StudentProfile, WardenProfile, AuthorizedStudent/Warden/Identity,
│   │   │                           # OtpChallenge, JWT auth, OTP signup/activation/reset, Super Admin views
│   │   ├── hostels/                # Hostel, HostelBlock, Room, Bed, RoomAllocation, occupancy/warden guards, seed_demo_data
│   │   ├── policies/               # PolicyRule, PolicyChangeLog, PolicyEngine, impact simulator
│   │   ├── exchange_requests/      # ExchangeRequest, eligibility check, browse, direct approve/reject, Celery expiry tasks
│   │   ├── matching/               # MatchingEngine DFS cycle finder (2..max_length), preview/run API, activate_full_pipeline
│   │   ├── proposals/              # ExchangeProposal, ProposalParticipant, unanimous accept/decline, timeout expiry
│   │   ├── approvals/              # Approval model, Two-Phase Atomic ApprovalService, execution_lock & rollback
│   │   ├── transfers/              # TransferRecord immutable ledger, ReportLab PDF transfer letter, CSV export
│   │   ├── audit/                  # AuditEntry tamper-evident log, request context extraction
│   │   ├── notifications/          # Notification model, dispatchers, mark-read API
│   │   ├── analytics/              # KPI summary, monthly trends, structured report builder, CSV export
│   │   └── integrations/           # P03 Hostel Adapter, ERP Roster Adapter, mock/live sync & email health test
│   ├── tests/                      # 9 integration/security test modules (+ 3 in apps/accounts/)
│   ├── requirements.txt
│   ├── Dockerfile
│   └── entrypoint.sh
├── frontend/
│   ├── public/images/              # Campus & role artwork assets (13 JPGs + SVGs)
│   ├── src/
│   │   ├── components/             # Navbar, DemoSwitcherModal, CycleGraphVisualizer, admin/, auth/, common/, layout/, student/, warden/
│   │   ├── context/                # AuthContext.jsx
│   │   ├── pages/                  # LandingPage, LoginPage, InteractiveDemo, admin/, auth/, chief_warden/, dean/, hostels/, student/, super_admin/, transfers/, warden/
│   │   ├── services/               # api.js (Axios instance + JWT interceptors + endpoint wrappers)
│   │   ├── utils/                  # dateUtils.js, lazyWithRetry.js, realtimeSync.js
│   │   ├── __tests__/              # core.test.jsx, setup.js
│   │   ├── App.jsx                 # React Router v6 routes + role guards + Suspense
│   │   └── index.css               # Tailwind layers & custom utility classes
│   ├── package.json
│   ├── tailwind.config.js
│   ├── vite.config.js
│   ├── eslint.config.js
│   ├── nginx.conf
│   └── vercel.json
├── docs/                           # LOCKING_STRATEGY.md, LOW_LEVEL_DESIGN.md, DEPLOYMENT.md
├── .github/workflows/ci.yml        # GitHub Actions backend pytest + frontend Vitest/lint/build
├── docker-compose.yml              # PostgreSQL + Redis + Django + Celery Worker + Celery Beat
├── docker-compose.prod.yml
└── render.yaml
```

---

## 4. Target MERN Directory Structure (`hostel-room-sharing-mern/`)

```text
hostel-room-sharing-mern/
├── backend/
│   ├── src/
│   │   ├── config/                 # env.js (strict validation), db.js (Mongoose + rs0 check), logger.js, cors.js
│   │   ├── constants/              # roles.js, statuses.js, policies.js, auditActions.js
│   │   ├── models/                 # Mongoose schemas & partial unique indexes
│   │   ├── validators/             # Zod schemas replicating DRF serializer validations
│   │   ├── middleware/             # auth.js, rbac.js, sanitize.js, rateLimiter.js, validate.js, errorHandler.js, upload.js
│   │   ├── services/               # Modular domain services (otp, email, hostel, policy, matching, proposal, approval, transferPdf, analytics, audit, notification, integration)
│   │   ├── controllers/            # Thin HTTP request/response handlers delegating to services
│   │   ├── routes/                 # Express routers mounted identically to config/urls.py (/api/v1/*, /api/*)
│   │   ├── jobs/                   # node-cron background jobs (proposal/request expiry, approval reminders)
│   │   ├── utils/                  # crypto.js, csv.js, apiResponse.js, asyncHandler.js, requestContext.js
│   │   ├── scripts/                # provisionSuperAdmin.js, seedDemoData.js, activateFullPipeline.js, migratePostgresToMongo.js
│   │   ├── app.js                  # Express application factory (testable without listening)
│   │   └── server.js               # HTTP bootstrap + DB connection + cron startup + graceful shutdown
│   ├── tests/                      # Vitest + Supertest integration, concurrency, migration, and security suites (10 files, 30 tests)
│   ├── package.json
│   └── .env.example
├── frontend/                       # Preserved React 18 SPA connected to Express APIs
├── documentation/                  # Complete Phase 3 migration docs & progress logs
├── .github/workflows/ci.yml        # MERN CI pipeline (Node/MongoDB tests + Frontend lint/test/build)
├── README.md
└── .gitignore
```

---

## 5. System Workflow & Architecture Overview

```text
  React 18 SPA (Vite / Tailwind)
       │
       │ HTTPS / Axios (Bearer JWT + Auto-Refresh + Blob Downloads)
       ▼
  Express.js API Gateway (/api/v1/*)
   ├─ Security Layer: Helmet + Strict CORS + Rate Limiting + NoSQL Sanitizer + Zod Validation
   ├─ Auth & RBAC: JWT Verify + session_version & account_status Check + Role/Scope Enforcement
   │
   ├─► Identity & Governance Service (Pre-Auth Rosters, HMAC-SHA256 OTP, Super Admin Lifecycle)
   ├─► Hostel & Occupancy Service (Hostel/Block/Room/Bed CRUD, Single-Warden & Bed Occupancy Guards)
   ├─► Policy & Request Service (Cooling-off, Fee Clearance, Disciplinary Hold, Floor Warning)
   ├─► Graph Matching Engine (G=(V,E) Compatibility Graph + Bounded DFS Cycles k=2..5 + Canonical Dedup)
   ├─► Atomic Swap Approval Service (MongoDB Session/Tx + UUID execution_lock + 2-Phase Reallocation)
   └─► Reporting, PDF & Audit Layer (TransferRecord, PDFKit Certificates, CSV Exports, AuditEntry, Notifications)
       │
       ▼
  MongoDB 8.2 (Mongoose ODM + Partial Unique Indexes + Replica Set Transactions)
```

---

## 6. Discovered Non-Negotiable Architecture Rules

1. **Multi-Prefix URL Compatibility**: Original Django `config/urls.py` mounted `accounts` under `/api/v1/auth/`, `/api/v1/accounts/`, `/api/v1/`, `/api/auth/`, `/api/accounts/`, `/api/` and other apps under `/api/v1/`. Frontend `api.js` calls `/api/v1/*` by default, while external/legacy tests hit aliases like `/api/v1/requests/`, `/api/v1/matches/`, `/api/v1/admin/policies/`, `/api/v1/super-admin/identities/`. All aliases must be preserved in Express routes.
2. **Error Envelope Compatibility**: Frontend components read `err.response?.data?.detail`, `err.response?.data?.error`, `err.response?.data?.non_field_errors?.[0]`, or `err.response?.data?.[field]?.[0]`. Backend error formatting must consistently return `{ success: false, status_code, detail, error, ...fieldErrors, errors }`.
3. **Serialized Identifier Consistency**: Django serialized SQL `id` along with nested objects (e.g. `allocation.bed.hostel_code`, `proposal.participants[].current_bed_label`). Mongoose `toJSON` transforms must expose string `id`, strip `_id`/`__v`, and never leak `password` or OTP secrets.
4. **Two-Phase Swap Execution Safety**: Moving `N` students simultaneously around occupied beds creates transient occupancy conflicts if updated naively in place. Phase 1 deallocates all active allocations (`is_active: false`) across participants; Phase 2 creates new active `RoomAllocation` documents (`is_active: true`), all enclosed in an atomic MongoDB transaction protected by a conditional `EXECUTING` + `execution_lock` state guard.
5. **Security Cleanups Over Original Source**: Source `backend/config/settings.py` contained hardcoded Gmail SMTP fallback credentials, and `apps/accounts/otp.py` logged plaintext OTPs and surfaced `active_otp` to Super Admin responses. In the MERN migration, all secrets come exclusively from environment variables, raw OTPs are never logged or persisted in plaintext, and production endpoints never return raw OTP values.
