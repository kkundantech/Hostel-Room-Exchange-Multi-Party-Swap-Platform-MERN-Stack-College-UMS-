# HostelSwap — Hostel Room Sharing & Multi-Party Exchange Platform (MERN Stack)

> **Enterprise Django-to-MERN Migration:** Strict **1:1 backend & database migration** of the **HostelSwap** institutional room exchange & UMS governance platform from **Django 5.2 + DRF + PostgreSQL 16 + Celery/Redis** to **MongoDB 8 + Mongoose 9 + Express.js + Node.js + React 18**, preserving **100% of the existing UI/UX, domain business rules, multi-party graph matching engine, atomic swap execution guarantees, and security posture**.

---

## 1. Project Overview

**HostelSwap** enables university students, hostel wardens, chief wardens, hostel administrators, deans, and super administrators to coordinate direct vacant-bed transfers and multi-party circular hostel room swaps (`A -> B -> ... -> A`) without occupancy deadlocks, gender-policy violations, or double-allocations.

Instead of manual spreadsheets or isolated 1-to-1 trades, the platform builds a directed compatibility graph over active exchange requests, runs bounded Depth-First Search (DFS) cycle detection across loops of **2 to 5 students** (configurable via live policy rules), enforces unanimous consent from all participants, and atomically executes multi-party bed swaps behind role-scoped warden approval and `execution_lock` concurrency protection.

---

## 2. Project Objectives (1:1 Migration Principles)

- **Zero-Redesign UI/UX Preservation:** Preserve the original React 18 + Tailwind CSS + Recharts SPA (`frontend/`), pages, modals, branding, layouts, responsive breakpoints, and routes intact.
- **Complete Django Backend Replacement:** Replace all 12 Django apps cleanly with modular Express routes, Zod validators, domain services, Mongoose schemas, `pdfkit` certificate streams, `node-cron` jobs, and `nodemailer`/HTTPS email adapters—eliminating all Python/Django runtime dependencies.
- **Database & Record Migration:** Replace PostgreSQL ORM models with 21 schema-validated Mongoose models + partial unique indexes (`1` active bed allocation per student & bed, `1` active exchange request per student), plus a zero-hardcoded-secret CLI migrator (`migratePostgresToMongo.js`) supporting Django `pbkdf2_sha256$` password hash continuity.
- **Security-First Engineering:** Eliminate source-repo credential leaks and raw OTP exposure; enforce Helmet, strict CORS allowlists, tiered rate limiting, NoSQL `$`-operator sanitization, `bcryptjs` (`cost = 12`), HMAC-SHA256 OTP digests, and instant `session_version` JWT revocation.

---

## 3. Technology Stack Comparison

| Layer | Original Stack (`Hostel-Room-Swap`) | Migrated MERN Stack |
| :--- | :--- | :--- |
| **Frontend SPA** | React 18.3, Vite, Tailwind CSS 3.4, React Router 6, Recharts, Lucide React, Axios | **Preserved** (`frontend/`) with authenticated Blob downloads & SPA Nginx routing |
| **Backend Runtime** | Python 3.12 + Django 5.2 + DRF 3.16 | **Node.js >= 20 LTS + Express.js 4.21** |
| **Database & ODM** | PostgreSQL 16 + Django ORM | **MongoDB 8 + Mongoose 9.13** (Partial unique indexes + `rs0` transaction support) |
| **Auth & Passwords** | SimpleJWT + PBKDF2 + Custom Active User Check | **`jsonwebtoken` (`HS256`) + `bcryptjs` (cost 12) + `session_version` revocation + Django `pbkdf2_sha256$` verifier** |
| **Validation** | DRF Serializers | **Zod 4 strict request validation** (zero mass-assignment) |
| **PDF & CSV Exports** | ReportLab + Python `csv` | **`pdfkit` in-memory PDF streams + CSV formula-safe sanitizer** |
| **Background Scheduler** | Celery + Redis + `django-celery-beat` | **`node-cron` in-process scheduler** (stale request/proposal expiry & approval reminders) |
| **Testing & QA** | `pytest-django` + Vitest | **Vitest 2.1 + Supertest 7 (`backend/tests/`, 10 files / 30 tests) + ESLint & Vitest (`frontend/`)** |

---

## 4. Key Features & Multi-Role Capabilities

### Institutional Onboarding & Governance
- **Super Admin Console (`/super-admin/*`):** Centralized `AuthorizedIdentity` registry (`STUDENT`, `WARDEN`, `CHIEF_WARDEN`, `HOSTEL_ADMIN`, `DEAN`), CSV bulk identity upload, invitation resend (without leaking OTPs), account suspend/reactivate/revoke (immediately invalidating active JWTs via `session_version`), and full security audit ledger.
- **Zero-Trust 3-Step OTP Activation & Signup (`/activate`, Modals):** Pre-authorized identities request CSPRNG 6-digit OTPs stored as HMAC-SHA256 digests (`5 min` TTL, `60s` cooldown, `5`-attempt lock), exchange for scoped tokens, and provision active profiles + initial bed allocations.
- **Hostel Admin Portal (`/admin/*`):** Manage Hostels, Blocks, Rooms, Auto-generated Beds (`A..F`), Authorized Student & Warden rosters, CSV bulk student/warden imports, live bed occupancy conflict guard, **Single-Warden-Per-Hostel** exclusivity enforcement, P03/ERP/Email diagnostics, and inventory resets.

### Policy Governance & Graph Matching Engine
- **Configurable Policy Engine & Simulator (`/admin/policies`):** Configure `EXCHANGE_COOLING_OFF_DAYS`, `REQUIRE_FEE_CLEARANCE`, `BLOCK_DISCIPLINARY_HOLD`, `MAX_CYCLE_LENGTH`, `PROPOSAL_EXPIRY_HOURS`, `ALLOW_CROSS_HOSTEL_SWAP`, and `ENFORCE_GENDER_RESTRICTION` with mandatory `change_reason` revision logs and open-request impact simulation.
- **Directed Graph DFS Cycle Matching (`backend/src/services/matching.service.js`):** Constructs compatibility edges respecting gender/category isolation and runs bounded DFS (`2..max_length` default `5`), deduplicating loops canonically and materializing disjoint swap proposals.

### Consent, Atomic Execution & Institutional Reporting
- **Unanimous Participant Consent (`/student/proposals`):** Any decline reverts non-declining participants cleanly back to `OPEN`; unanimous acceptance promotes proposals to `PENDING_APPROVAL`.
- **Two-Phase Atomic Approval (`backend/src/services/approval.service.js`):** Guarded by conditional `EXECUTING` + `execution_lock` CAS lock and MongoDB transaction/compensating rollback—deallocating old beds in Phase 1 before assigning target beds in Phase 2 across N participants—plus Warden direct vacant-bed assignment (`DIRECT` transfers).
- **Transfer Ledger, Official PDF Certificates & Executive Analytics (`/transfers`, `/analytics`, `/dean`):** Scoped immutable `TransferRecord` ledger, authenticated PDFKit transfer letters, formula-escaped CSV exports, 6-month historical trends, and Dean/Chief Warden read-only oversight.

---

## 5. Architecture Diagram

```mermaid
flowchart TD
    UI["React 18 SPA (Vite / Tailwind CSS / Axios)"] -->|"HTTPS + Bearer JWT + Blob Downloads"| GW["Express.js API Gateway (/api/v1/*)"]
    GW --> SEC["Security Middleware (Helmet, Strict CORS, Rate Limiters, NoSQL $ Sanitizer, Zod)"]
    SEC --> AUTH["Auth & RBAC (JWT Verify, session_version Check, Role/Hostel Scope Guard)"]
    AUTH --> SVC_ID["Identity & OTP Service (HMAC-SHA256 OTP, SMTP/Brevo/Resend, Super Admin Lifecycle)"]
    AUTH --> SVC_HS["Hostel & Allocation Service (CRUD, Live Bed Guard, Single-Warden Exclusivity)"]
    AUTH --> SVC_PL["Policy & Request Engine (Eligibility, Cooling-Off, Floor Advisory, Impact Simulator)"]
    SVC_PL --> DFS["Graph DFS Matching Engine (Directed Compatibility Graph, Cycles k=2..5, Canonical Dedup)"]
    DFS --> PROP["Proposal Consent Workflow (Unanimous Accept / Rollback on Decline)"]
    PROP --> ATOMIC["Two-Phase Atomic Approval Service (CAS execution_lock + Phase 1/2 Bed Swap + PDFKit)"]
    SVC_ID --> DB[("MongoDB 8 + Mongoose ODM (21 Collections, Partial Unique Indexes, rs0 Tx)")]
    SVC_HS --> DB
    ATOMIC --> DB
    CRON["node-cron Scheduler (Stale Expiry & Reminders)"] --> DB
```

---

## 6. Project Structure

```text
hostel-room-sharing-mern/
├── backend/
│   ├── src/
│   │   ├── config/                 # env.js (strict secret checks), db.js (tx fallback), cors.js, logger.js
│   │   ├── constants/              # roles.js, statuses.js, policies.js, auditActions.js
│   │   ├── controllers/            # Thin HTTP handlers (auth, activation, hostel, policy, matching, proposal, approval, transfer, superAdmin, ...)
│   │   ├── jobs/                   # exchangeJobs.js (node-cron expiry sweeps & reminders)
│   │   ├── middleware/             # auth.js, sanitize.js, rateLimiter.js, validate.js, upload.js, errorHandler.js
│   │   ├── models/                 # 21 Mongoose models + plugins/toJsonPlugin.js + partial unique indexes
│   │   ├── routes/                 # Modular Express routers mounted at /api/v1/* and legacy /api/* aliases
│   │   ├── scripts/                # provisionSuperAdmin.js, seedDemoData.js, activateFullPipeline.js, migratePostgresToMongo.js
│   │   ├── services/               # Reusable domain business logic (matching DFS, atomic approval, PDFKit, OTP, email, audit, etc.)
│   │   ├── utils/                  # apiError.js, asyncHandler.js, crypto.js, csv.js, pagination.js, requestContext.js
│   │   ├── validators/             # Strict Zod request body/query schemas
│   │   ├── app.js                  # Express app factory
│   │   └── server.js               # Entrypoint, DB connection, cron init & graceful shutdown
│   ├── tests/                      # 10 Vitest + Supertest integration, concurrency, migration & security suites (30 tests)
│   ├── .env.example
│   ├── Dockerfile
│   ├── vitest.config.mjs
│   └── package.json
├── frontend/
│   ├── public/images/              # Campus & persona artwork assets
│   ├── src/
│   │   ├── __tests__/              # Vitest + RTL unit & component tests (core.test.jsx)
│   │   ├── components/             # Layout, Navbar, DemoSwitcherModal, CycleGraphVisualizer, role modals
│   │   ├── context/                # AuthContext.jsx
│   │   ├── pages/                  # Student, Warden, Chief Warden, Admin, Super Admin, Dean, Analytics, Transfers, Auth
│   │   ├── services/               # api.js (Axios JWT + refresh interceptors + downloadAuthenticatedFile helper)
│   │   └── utils/                  # dateUtils.js, lazyWithRetry.js, realtimeSync.js
│   ├── Dockerfile
│   ├── eslint.config.js
│   ├── nginx.conf                  # Production Nginx reverse proxy (/api/* -> backend:8000) & SPA routing
│   ├── package.json
│   └── vite.config.js              # Dev server on :3000 with /api proxy -> 127.0.0.1:8000
├── documentation/                  # 9 architecture, traceability, DB/API mapping, testing & security audit docs
├── .github/workflows/ci.yml        # Automated CI for backend Vitest/audit and frontend ESLint/Vitest/Vite build
├── .env.production.example
├── docker-compose.yml              # Mongo 8 (rs0) + Express Backend + Nginx Frontend
├── .gitignore
└── README.md
```

---

## 7. Installation Requirements

- **Node.js:** `>= 20.0.0` (tested on Node `22.x`) & **npm** `>= 10`
- **MongoDB:** `>= 7.0` / `8.0` (local `mongod` or Docker container; replica set `rs0` recommended for production ACID multi-document transactions)
- *(Optional, data migration only)* **PostgreSQL `psql` CLI** if running one-time import from an existing Django PostgreSQL database via `migrate:postgres`.
- **Docker & Docker Compose** (optional, for containerized full-stack execution).

---

## 8. Environment Variables

Copy templates before running (`.env` files are excluded from Git by `.gitignore`):

- **Root production Docker template:** [`.env.production.example`](./.env.production.example)
- **Backend template:** [`backend/.env.example`](./backend/.env.example)

| Variable | Description | Dev Default / Production Rule |
| :--- | :--- | :--- |
| `NODE_ENV` | Runtime environment (`development` / `production` / `test`) | `development` (`production` enforces strong secrets >= 32 chars) |
| `PORT` | Express HTTP port | `8000` |
| `MONGO_URI` | Primary MongoDB URI (include `?replicaSet=rs0` on replica sets) | `mongodb://127.0.0.1:27017/hostel_exchange_dev` |
| `MONGO_TEST_URI` | Isolated database URI used in Vitest (`NODE_ENV=test`) | `mongodb://127.0.0.1:27017/hostel_exchange_test_suite` |
| `JWT_ACCESS_SECRET` | HS256 signing key for 12h access tokens | **Required (>= 32 random chars) in production** |
| `JWT_REFRESH_SECRET` | HS256 signing key for 7d refresh tokens | **Required (>= 32 random chars) in production** |
| `OTP_HMAC_SECRET` | Cryptographic pepper for HMAC-SHA256 OTP digests | **Required (>= 32 random chars) in production** |
| `CORS_ALLOWED_ORIGINS` | Comma-separated allowed browser origins | `http://localhost:3000,http://127.0.0.1:3000,...` |
| `FRONTEND_URL` | Canonical client URL | `http://localhost:3000` |
| `EMAIL_PROVIDER` | Outbound OTP/alert driver (`console` \| `smtp` \| `brevo` \| `resend`) | `console` (redacts OTPs in non-test logs) |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS` | SMTP server settings when `EMAIL_PROVIDER=smtp` | Empty by default |
| `BREVO_API_KEY` / `RESEND_API_KEY` | Cloud HTTPS mail keys when using `brevo` or `resend` | Empty by default |
| `INTEGRATION_MOCK_MODE` | Toggle simulated vs live P03/ERP adapters | `true` |
| `ENABLE_CRON_JOBS` | Enable `node-cron` background expiry/reminder jobs | `true` (disabled in `NODE_ENV=test`) |
| `VITE_API_BASE_URL` | *(Optional frontend)* Explicit API base URL if not proxied | Defaults cleanly to `/api/v1` |
| `VITE_ENABLE_DEMO` | *(Optional frontend)* Enable demo credential modal in production | `false` recommended in production |

---

## 9. MongoDB Setup (Local & PostgreSQL Data Migration)

1. Start MongoDB locally on port `27017` (for replica-set transactions, initialize `rs0` once in `mongosh`: `rs.initiate()`).
2. Choose **either**:
   - **Fresh Demo Campus Seed:**
     ```bash
     cd backend
     npm run provision:superadmin
     npm run seed
     npm run activate:pipeline
     ```
   - **Migrate Existing Data from Legacy PostgreSQL (`Hostel-Room-Swap` DB):**
     ```bash
     cd backend
     # Set PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD in your shell session
     npm run migrate:postgres -- --clean
     ```
     *(Migrated `pbkdf2_sha256$` Django password hashes verify transparently and upgrade to `bcrypt` cost 12 on login.)*

---

## 10. Backend Installation & Setup

```bash
cd backend
cp .env.example .env      # Update secrets & mail provider as needed
npm ci
npm start                 # Starts Express API on http://127.0.0.1:8000
```

---

## 11. Frontend Installation & Setup

```bash
cd frontend
npm ci
npm run dev               # Starts Vite dev server on http://localhost:3000 (proxies /api -> :8000)
```

---

## 12. Development & Docker Commands

- **Backend Dev (watch mode):** `npm --prefix backend run dev`
- **Frontend Dev:** `npm --prefix frontend run dev`
- **Production Vite Bundle:** `npm --prefix frontend run build`
- **Full Containerized Stack (`Mongo 8 rs0 + Express + Nginx SPA`):**
  ```bash
  docker compose up --build
  ```

---

## 13. API Overview

Full request/response contracts are documented in [`documentation/API_ENDPOINT_MAPPING.md`](./documentation/API_ENDPOINT_MAPPING.md):

| Domain | Base Endpoints | Key Capabilities |
| :--- | :--- | :--- |
| **Health** | `GET /api/health/`, `/healthz` | Server + MongoDB connectivity probe |
| **Auth & Session** | `/api/v1/auth/{login,token/refresh,logout,me,password/change}` | Identifier login, JWT refresh/blacklist, `session_version` revocation |
| **Onboarding & Reset** | `/api/v1/activation/*`, `/auth/{student,warden}/signup/*`, `/auth/password/*` | 3-step HMAC OTP verification, signup, password reset |
| **Super Admin** | `/api/v1/super-admin/{authorized-identities,accounts,audit-logs,metrics}/*` | Unified RBAC registry, CSV import, suspend/reactivate/revoke, executive metrics |
| **Admin Rosters** | `/api/v1/admin/authorized-{students,wardens}/*` | Pre-auth CRUD, CSV import, deallocation, single-warden exclusivity |
| **Hostels & Beds** | `/api/v1/{hostels,blocks,rooms,beds,allocations}/*` | Auto-beds, `/rooms/check-occupancy/`, `/hostels/check-warden/`, `/allocations/me/` |
| **Policies & Requests** | `/api/v1/{policies,exchange-requests}/*` | Rule history, impact simulator, eligibility, browse, withdraw, direct approve/reject |
| **Matching & Proposals** | `/api/v1/{matching,proposals}/*` | DFS preview/run (`2..5`), participant unanimous accept/decline |
| **Approvals & Transfers** | `/api/v1/{approvals,approval-records,transfers}/*` | Two-phase atomic execution, transfer ledger, PDFKit letter download, CSV export |
| **Analytics & System** | `/api/v1/{notifications,audit-logs,admin/analytics,admin/reports,admin/integrations}/*` | Notifications, audit trail, trends, reports CSV, P03/ERP/email diagnostics |

---

## 14. Testing Instructions

```bash
# Backend integration, DFS matching, concurrency & security suites (requires local MongoDB)
cd backend
npm test
npm audit --omit=dev

# Frontend ESLint, Vitest component suite & production Vite build
cd ../frontend
npm run lint
npm test
npm run build
```

**Latest Verified Automated Test Results:**
- **Backend (`backend/tests/`, Vitest + Supertest):** `10/10` test files passed, `30/30` tests passed (`npm test`).
- **Frontend (`frontend/`):** ESLint (`0` errors), Vitest (`1/1` file, `7/7` tests passed in `core.test.jsx`), Vite production build (`2493` modules transformed cleanly).
- **Production Dependency Audit (`backend/`):** `npm audit --omit=dev` -> `0` vulnerabilities.

---

## 15. UI & Visual Preservation Status

All original React pages, Tailwind design tokens, animations, Recharts visualizations, role sidebars, modals, and campus artwork assets under [`frontend/public/images/`](./frontend/public/images/) are preserved intact from `Hostel-Room-Swap`. The only frontend functional modifications made were converting protected CSV/PDF download links in [`frontend/src/services/api.js`](./frontend/src/services/api.js) and the 5 export/letter buttons to use authenticated Axios Blob downloads (`Authorization: Bearer`), and removing legacy Django `/admin/` & `/static/` proxy blocks from [`frontend/nginx.conf`](./frontend/nginx.conf) so React Admin routes resolve properly.

> **Verification Note:** Automated browser visual regression via Chrome DevTools could not connect (`DevToolsActivePort` missing in the local Chrome profile); full automated unit/integration/Supertest verification and production bundle builds passed cleanly. Complete the manual/automated browser checklist in [`documentation/TESTING_CHECKLIST.md`](./documentation/TESTING_CHECKLIST.md) against your target environment before production release.

---

## 16. Security Considerations

See [`documentation/SECURITY_AUDIT.md`](./documentation/SECURITY_AUDIT.md) for the full control & vulnerability audit:
- Removed original Django hardcoded SMTP credentials and plaintext OTP logging/API fields.
- Helmet headers, strict `CORS_ALLOWED_ORIGINS` allowlists, tiered `express-rate-limit` throttling, recursive NoSQL `$`/prototype sanitization, strict Zod schemas, `multer` upload size/MIME validation, CSV formula escaping (`=`, `+`, `-`, `@`), and server-side RBAC + hostel scope enforcement.
- **Important:** Never commit real `.env` files, database dumps, or API keys. Rotate any credentials shared in local development logs before production deployment.

---

## 17. Deployment Instructions

1. Provision a MongoDB 8+ replica set (`rs0`) with TLS and SCRAM-SHA-256 authentication.
2. Deploy `backend/` (`Dockerfile` or Node 20+ runtime) with `NODE_ENV=production`, strong random `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `OTP_HMAC_SECRET` (`>= 32` chars), explicit `CORS_ALLOWED_ORIGINS` / `FRONTEND_URL`, and `EMAIL_PROVIDER=brevo` or `resend` / authenticated SMTP.
3. Build `frontend/` (`npm run build`) with `VITE_ENABLE_DEMO=false` (and `VITE_API_BASE_URL` if hosted separately from Nginx `/api` proxy) and serve static artifacts via Nginx ([`frontend/nginx.conf`](./frontend/nginx.conf)) or Vercel ([`frontend/vercel.json`](./frontend/vercel.json)) over HTTPS.

---

## 18. Migration Documentation Index

- [`documentation/PROJECT_ANALYSIS.md`](./documentation/PROJECT_ANALYSIS.md)
- [`documentation/COMPLETE_FEATURE_INVENTORY.md`](./documentation/COMPLETE_FEATURE_INVENTORY.md)
- [`documentation/DJANGO_TO_MERN_MAPPING.md`](./documentation/DJANGO_TO_MERN_MAPPING.md)
- [`documentation/API_ENDPOINT_MAPPING.md`](./documentation/API_ENDPOINT_MAPPING.md)
- [`documentation/DATABASE_SCHEMA_MAPPING.md`](./documentation/DATABASE_SCHEMA_MAPPING.md)
- [`documentation/MIGRATION_PLAN.md`](./documentation/MIGRATION_PLAN.md)
- [`documentation/TESTING_CHECKLIST.md`](./documentation/TESTING_CHECKLIST.md)
- [`documentation/SECURITY_AUDIT.md`](./documentation/SECURITY_AUDIT.md)
- [`documentation/MIGRATION_PROGRESS.md`](./documentation/MIGRATION_PROGRESS.md)

---

## 19. Acknowledgments

This project is a 1:1 MERN Stack architecture and database migration of the original Django + React platform:
- **Original Repository:** [kkundantech/Hostel-Room-Swap](https://github.com/kkundantech/Hostel-Room-Swap)
- **MERN Repository:** [kkundantech/Hostel-Room-Exchange-Multi-Party-Swap-Platform-MERN-Stack-College-UMS-](https://github.com/kkundantech/Hostel-Room-Exchange-Multi-Party-Swap-Platform-MERN-Stack-College-UMS-)
