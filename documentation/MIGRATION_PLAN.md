# Migration Plan — Django + PostgreSQL -> MERN Stack

## 1. Phase-by-Phase Execution Roadmap & Git Strategy

| Phase | Target Branch (`from develop`) | Milestones & Deliverables | Verification Gate |
| :--- | :--- | :--- | :--- |
| **Phase 1: Repo Setup** | `main` -> `develop` | Verify & clone source/dest repos; init `.gitignore`, initial tracker, push `main` | Remotes verified (`Hostel-Room-Swap` untouched); `origin/main` live |
| **Phase 2: Code Audit** | `feature/repository-audit` | Full line-by-line audit of 12 Django apps, 12 test suites, React pages/components/modals, CI/Docker | Every backend/frontend file audited |
| **Phase 3: Docs & Plan** | `feature/repository-audit` -> `develop` | Complete all 9 docs in `documentation/`, feature traceability matrix, DB & API mappings | All 9 docs reviewed & pushed to `develop` |
| **Phase 4: MERN Scaffold & MongoDB** | `feature/backend-migration` -> `develop` | Initialize modular `backend/` + preserved `frontend/` + MongoDB replica set (`rs0`) + CI skeleton | `frontend` Vitest/lint/build green; `backend` health & MongoDB ping pass |
| **Phase 5: Models & Seed Scripts** | `feature/mongodb-integration` -> `develop` | Implement all 20 Mongoose models, partial unique indexes, connection manager, & CLI seeders | Indexes built; `seedDemoData` runs idempotently with zero orphan allocations |
| **Phase 6: Auth, OTP & Governance** | `feature/authentication` -> `develop` | Implement bcrypt, JWT + `session_version` revocation, RBAC, OTP HMAC challenges, Super Admin & Roster APIs | Auth, OTP signup/activation/reset, Super Admin, & permission Vitest suites pass |
| **Phase 7: Core APIs & Swap Engine** | `feature/core-apis` -> `develop` | Hostels/Rooms/Beds, Policy engine+simulator, Requests+Browse, DFS Matching Engine (`2..5`), Proposals, Two-Phase Atomic Approval + Direct Vacant Bed, PDF Transfers, Audit, Notifications, Analytics, Integrations, Cron jobs | Full Django parity test suite ported to Vitest + Supertest & concurrency race tests pass |
| **Phase 8: Frontend Integration** | `feature/frontend-integration` -> `develop` | Connect Vite proxy/API URL, fix authenticated PDF/CSV downloads (blob download instead of unauthenticated `<a href>`), verify all portals load without regression | Zero console errors; all forms/modals/tables/downloads functional |
| **Phase 9: Security Hardening & Audits** | `feature/testing` -> `develop` | Helmet, strict CORS, rate limiting, NoSQL `$` sanitization, `npm audit`, security test suite, update `SECURITY_AUDIT.md` | All negative security tests pass; zero critical leaks |
| **Phase 10: E2E & Visual Verification** | `feature/testing` -> `develop` | Live browser E2E walkthrough across Student, Warden, Admin, Super Admin, Dean across Desktop & Mobile viewports | Visual & functional parity verified in real Chrome browser |
| **Phase 11: Final Docs & Release** | `docs/project-documentation` -> `develop` -> `main` | Complete professional `README.md`, finalize `TESTING_CHECKLIST.md` & `MIGRATION_PROGRESS.md`, merge `develop` -> `main`, push & verify clean standalone execution | `main` contains clean verified release |

---

## 2. Technical Dependency Sequence

```text
[Config/Env/Logger] -> [MongoDB & Replica Set rs0] -> [Mongoose Models + Partial Unique Indexes]
        │
        ▼
[Auth/JWT + RBAC + Rate Limiters + Audit Helper]
        │
        ├──► [OTP & Email Service] -> [Activation / Signup / Reset / SuperAdmin & Admin Rosters]
        └──► [Hostels / Blocks / Rooms / Beds / Allocation Sync]
                   │
                   ▼
             [Policy Engine & Simulator] -> [Exchange Requests & Direct Approval]
                   │
                   ▼
             [DFS Graph Matching Engine] -> [Proposals Consent] -> [2-Phase Atomic Approval]
                   │                                                      │
                   └──────────────────────────────────────────────────────▼
                                    [Transfer Records + PDFKit + Analytics + Cron]
```

---

## 3. Identified Migration Risks & Mitigations

| Risk | Impact | Mitigation Strategy |
| :--- | :--- | :--- |
| **Standalone MongoDB disables multi-doc transactions** | Multi-party swap fails mid-flight or errors on `startSession()` | Initialize local/Docker `mongod` with `--replSet rs0` + `rs.initiate()`, AND keep deterministic conditional `execution_lock` + cleanup recovery so concurrency invariants hold everywhere. |
| **React `<a href>` / `window.open` downloads drop Bearer JWT** | Authenticated PDF transfer letters & CSV exports fail with `401` | Keep strict JWT auth on `/transfers/:id/letter/`, `/transfers/export-csv/`, `/admin/reports/export-csv/` AND minimally update those download handlers in React to download via authenticated `apiClient` Blob (`responseType: 'blob'`). |
| **Frontend vs. original Django JSON field mismatches** | Blank table cells (`from_bed_label`, `summary_metrics`, `cycles_found`, `by_cycle_length[].length`) | Provide backward/frontend-compatible serializer aliases in Node controllers (`old_bed_label` + `from_bed_label`, nested `bed` object on `/allocations/me/`, etc.). |
| **Mongoose `_id` ObjectId vs. Django int IDs in React formatting** | `#RS-${id}` or `.slice(0, 8)` UI rendering differences | Configure Mongoose `toJSON` virtual `id` string everywhere; use `.slice(0, 8)` safely in UI (`AdminProposalsPage` already uses `String(prop.id).slice(0, 8)`). |
| **Windows Sandbox / Git ancestor repo pitfall** | Running bare `git` hits parent `Desktop/.git` | Always execute `git -C hostel-room-sharing-mern <cmd>` explicitly. |
| **Hardcoded SMTP secrets in original `settings.py`** | Credential exposure if copied into MERN repo | Strip completely; enforce env vars with safe mock/console transport in development/tests. |

---

## 4. Rollback Strategy

- Original `kkundantech/Hostel-Room-Swap` repository remains untouched and isolated as read-only reference at all times.
- Each phase executes on an isolated `feature/*` branch off `develop`; failed tests or broken refactors revert cleanly to the last verified `develop` commit without touching `main`.
- `main` only receives verified fast-forward or reviewable merge commits from `develop`.
