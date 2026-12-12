# Database Schema Mapping (PostgreSQL 16 / Django ORM -> MongoDB 8.2 / Mongoose)

This document defines the exact MongoDB collections, Mongoose schemas, embedded vs. referenced relationship strategies, partial unique indexes, concurrency locking invariants, and data migration/verification plan.

---

## 1. Document-Oriented Data Modeling Decisions

Rather than naively translating every relational join table, we preserve normalized collections where independent querying and partial uniqueness invariants are critical, while embedding tightly coupled sub-entities (such as cycle participant legs and warden hostel scope snapshots) safely:

1. **Preserved Separate Collections (High Query Independence & Partial Uniqueness)**:
   - `users`, `studentprofiles`, `wardenprofiles`
   - `authorizedstudents`, `authorizedwardens`, `authorizedidentities`, `otpchallenges`, `blacklistedtokens`
   - `hostels`, `hostelblocks`, `rooms`, `beds`, `roomallocations`
   - `policyrules`, `policychangelogs`
   - `exchangerequests`, `exchangeproposals`, `approvals`, `transferrecords`
   - `auditentries`, `notifications`
2. **Embedded Documents**:
   - `ProposalParticipant` (`step_order`, `student`, `exchange_request`, `current_bed`, `proposed_bed`, `current_bed_label`, `proposed_bed_label`, `accepted`, `declined`, `responded_at`, `comments`) -> **Embedded inside `ExchangeProposal.participants[]`**! Every query touching proposal legs operates on the whole cycle atomically anyway, and embedding eliminates race-prone multi-table joins during consent checks and cycle execution while remaining indexable on `participants.student` and `participants.exchange_request`.
   - `AuthorizedIdentity.assigned_hostel_codes` / `WardenProfile.assigned_hostels` -> Stores `[ObjectId]` references to `Hostel` (while denormalizing hostel codes cleanly on serialized API outputs).

---

## 2. Collection-by-Collection Mapping

### A. Accounts & Governance
1. **`users`** (`Django: accounts.User`)
   - Fields: `username`, `email` (unique lowercase), `password` (`bcryptjs` hash, `select: false`), `first_name`, `last_name`, `role` (`STUDENT | WARDEN | CHIEF_WARDEN | HOSTEL_ADMIN | DEAN | SUPER_ADMIN`), `phone`, `registration_number` (sparse unique upper), `account_status` (`INVITED | PENDING_VERIFICATION | ACTIVE | SUSPENDED | REVOKED`), `is_verified_student` (bool), `is_active` (bool), `is_staff` (bool), `session_version` (int, default `1`), `otp_verified_at` (Date), `last_login` (Date), `created_at`, `updated_at`.
   - Indexes: `{ email: 1 }` unique, `{ username: 1 }` sparse unique, `{ registration_number: 1 }` partial unique (string & non-empty), `{ role: 1, account_status: 1 }`.

2. **`studentprofiles`** (`Django: accounts.StudentProfile`)
   - Fields: `user` (ObjectId ref `User`, unique), `roll_number` (unique upper), `gender` (`MALE | FEMALE | OTHER`), `hostel_category` (`BOYS | GIRLS`), `department`, `year_of_study` (int `1..6`), `fee_clearance` (bool), `has_disciplinary_hold` (bool), `last_exchange_at` (Date).

3. **`wardenprofiles`** (`Django: accounts.WardenProfile`)
   - Fields: `user` (ObjectId ref `User`, unique), `employee_id` (unique upper), `assigned_hostels` (`[ObjectId]` ref `Hostel`).

4. **`authorizedstudents`** (`Django: accounts.AuthorizedStudent`)
   - Fields: `registration_number` (unique upper, 8 chars), `email` (unique lower), `full_name`, `gender` (`MALE | FEMALE | OTHER`), `approved_eligibility` (`BOYS | GIRLS`), `department`, `year_of_study`, `initial_hostel_code`, `initial_room`, `initial_bed`, `authorization_status` (`ACTIVE | SUSPENDED | REVOKED`), `is_registered` (bool), `registered_user` (ObjectId ref `User`), `authorized_by` (ObjectId ref `User`), timestamps.

5. **`authorizedwardens`** (`Django: accounts.AuthorizedWarden`)
   - Fields: `warden_id` (unique upper), `email` (unique lower), `full_name`, `role` (`WARDEN | CHIEF_WARDEN`), `phone`, `assigned_hostels` (`[ObjectId]` ref `Hostel`), `authorization_status` (`ACTIVE | SUSPENDED | REVOKED`), `is_registered` (bool), `registered_user` (ObjectId ref `User`), `authorized_by` (ObjectId ref `User`), timestamps.

6. **`authorizedidentities`** (`Django: accounts.AuthorizedIdentity`)
   - Fields: `institution_id` (unique upper), `full_name`, `trusted_email` (lower), `role` (`STUDENT | WARDEN | CHIEF_WARDEN | HOSTEL_ADMIN | DEAN`), `gender`, `eligibility_classification`, `department`, `year_of_study`, `initial_hostel_code`, `initial_room`, `initial_bed`, `assigned_hostel_ids` (`[String]`), `permissions` (`[String]`), `account_status` (`INVITED | PENDING_VERIFICATION | ACTIVE | SUSPENDED | REVOKED`), `otp_hash`, `otp_expires_at`, `otp_attempts`, `last_otp_sent_at`, `user` (ObjectId ref `User`), `created_by` (ObjectId ref `User`), timestamps.

7. **`otpchallenges`** (`Django: accounts.OtpChallenge`)
   - Fields: `purpose` (`STUDENT_SIGNUP | WARDEN_SIGNUP | PASSWORD_RESET | ACCOUNT_ACTIVATION`), `identifier` (upper), `email` (lower), `code_hash` (HMAC-SHA256 hex), `expires_at` (Date), `attempt_count` (int), `max_attempts` (int, default `5`), `is_used` (bool), `verification_token` (string sparse unique), `verification_expires_at` (Date), `last_sent_at` (Date), timestamps.
   - Indexes: `{ purpose: 1, identifier: 1, created_at: -1 }`, `{ expires_at: 1 }` (or cleanup query).

8. **`blacklistedtokens`** (`SimpleJWT Blacklist`)
   - Fields: `jti` (unique), `token_hash` (unique), `user` (ObjectId ref `User`), `expires_at` (Date TTL index `expireAfterSeconds: 0`).

---

### B. Campus Infrastructure & Occupancy
9. **`hostels`** (`Django: hostels.Hostel`)
   - Fields: `name` (unique), `code` (unique upper), `hostel_category` (`BOYS | GIRLS`), `total_floors` (int), `description`, `is_active` (bool), timestamps.

10. **`hostelblocks`** (`Django: hostels.HostelBlock`)
    - Fields: `hostel` (ObjectId ref `Hostel`), `name`, `floor_count` (int), `gender_restriction` (`BOYS | GIRLS | COED`).
    - Index: `{ hostel: 1, name: 1 }` unique.

11. **`rooms`** (`Django: hostels.Room`)
    - Fields: `block` (ObjectId ref `HostelBlock`), `hostel` (ObjectId ref `Hostel` denormalized for fast scoping), `room_number`, `floor` (int), `room_type` (`SINGLE | DOUBLE | TRIPLE | QUAD`), `capacity` (int `1..6`), `is_active` (bool), `is_available_for_exchange` (bool), timestamps.
    - Index: `{ block: 1, room_number: 1 }` unique.

12. **`beds`** (`Django: hostels.Bed`)
    - Fields: `room` (ObjectId ref `Room`), `bed_number` (`A..F`), `is_active` (bool).
    - Index: `{ room: 1, bed_number: 1 }` unique.

13. **`roomallocations`** (`Django: hostels.RoomAllocation`)
    - Fields: `student` (ObjectId ref `User`), `bed` (ObjectId ref `Bed`), `allocated_at` (Date), `released_at` (Date, nullable), `is_active` (bool, default `true`), timestamps.
    - **Critical Invariant Partial Unique Indexes**:
      - `{ student: 1 }, { unique: true, partialFilterExpression: { is_active: true } }` (1 active bed per student!)
      - `{ bed: 1 }, { unique: true, partialFilterExpression: { is_active: true } }` (1 active student per bed!)

---

### C. Policies, Requests, Matching & Swap Ledgers
14. **`policyrules`** & **`policychangelogs`** (`Django: policies.*`)
    - `PolicyRule`: `key` (unique), `value`, `value_type` (`INT | BOOL | STR`), `description`, `is_active`, `updated_by` (ObjectId ref `User`), `updated_at`.
    - `PolicyChangeLog`: `rule` (ObjectId ref `PolicyRule`), `old_value`, `new_value`, `changed_by` (ObjectId ref `User`), `reason`, `changed_at`.

15. **`exchangerequests`** (`Django: exchange_requests.ExchangeRequest`)
    - Fields: `student` (ObjectId ref `User`), `current_bed` (ObjectId ref `Bed`), `preferred_hostel` (ObjectId ref `Hostel`, nullable), `preferred_block` (ObjectId ref `HostelBlock`, nullable), `preferred_room_type` (`SINGLE | DOUBLE | TRIPLE | QUAD | ''`), `preferred_floor` (string), `preferred_bed` (ObjectId ref `Bed`, nullable), `reason` (string), `status` (`OPEN | MATCHED | WITHDRAWN | EXPIRED | COMPLETED | CANCELLED`), `assigned_to` (ObjectId ref `User`, nullable), `assignment_notes`, `internal_notes` (`[{ author, author_email, note, created_at }]`), `expires_at` (Date), timestamps.
    - **Critical Invariant Partial Unique Index**:
      - `{ student: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['OPEN', 'MATCHED'] } } }` (Max 1 active request per student!)

16. **`exchangeproposals`** (`Django: proposals.ExchangeProposal` + embedded `ProposalParticipant`)
    - Fields: `reference_code` (unique e.g. `SWP-XXXXXX`), `cycle_length` (int `2..5`), `cycle_signature` (canonical sorted key to prevent duplicate concurrent identical proposals), `status` (`PENDING_ACCEPTANCE | PENDING_APPROVAL | EXECUTING | APPROVED | DECLINED | REJECTED | EXPIRED`), `execution_lock` (String UUID nullable — pessimistic atomic guard!), `expires_at` (Date), `participants` (`[ParticipantSubSchema]`), timestamps.
    - `ParticipantSubSchema`: `step_order`, `student` (ObjectId ref `User`), `exchange_request` (ObjectId ref `ExchangeRequest`), `current_bed` (ObjectId ref `Bed`), `proposed_bed` (ObjectId ref `Bed`), `current_bed_label`, `proposed_bed_label`, `accepted` (bool), `declined` (bool), `responded_at` (Date), `comments`.
    - Indexes: `{ status: 1, expires_at: 1 }`, `{ 'participants.student': 1 }`, `{ 'participants.exchange_request': 1 }`.

17. **`approvals`** (`Django: approvals.Approval`)
    - Fields: `proposal` (ObjectId ref `ExchangeProposal`, sparse unique when direct_request is null), `direct_request` (ObjectId ref `ExchangeRequest`, sparse unique when proposal is null), `approver` (ObjectId ref `User`), `decision` (`APPROVED | REJECTED`), `remarks`, `decided_at` (Date).

18. **`transferrecords`** (`Django: transfers.TransferRecord`)
    - Fields: `proposal` (ObjectId ref `ExchangeProposal`, nullable), `direct_request` (ObjectId ref `ExchangeRequest`, nullable), `student` (ObjectId ref `User`), `old_bed` (ObjectId ref `Bed`), `new_bed` (ObjectId ref `Bed`), `old_bed_label`, `new_bed_label`, `transfer_type` (`CYCLE | DIRECT`), `transferred_at` (Date), `approved_by` (ObjectId ref `User`).
    - Index: `{ student: 1, transferred_at: -1 }`.

19. **`auditentries`** (`Django: audit.AuditEntry`)
    - Fields: `actor` (ObjectId ref `User`, nullable), `actor_email`, `action`, `target_type`, `target_id`, `description`, `metadata` (Mixed object), `ip_address`, `user_agent`, `created_at`.
    - Index: `{ action: 1, created_at: -1 }`, `{ target_type: 1, target_id: 1 }`.

20. **`notifications`** (`Django: notifications.Notification`)
    - Fields: `recipient` (ObjectId ref `User`), `notification_type`, `title`, `message`, `is_read` (bool), `related_proposal` (ObjectId ref `ExchangeProposal`, nullable), `created_at`.
    - Index: `{ recipient: 1, is_read: 1, created_at: -1 }`.

---

## 3. Atomic Locking & Data Integrity Strategy

Porting `docs/LOCKING_STRATEGY.md`:
1. Local/production MongoDB runs as a **replica set (`rs0`)** so Mongoose `session.withTransaction()` guarantees cross-collection atomicity (`RoomAllocation`, `ExchangeProposal`, `ExchangeRequest`, `Approval`, `TransferRecord`, `StudentProfile`, `AuditEntry`).
2. Before entering the reallocation loop inside `approval.service.js`:
   - Atomically claim the proposal with `ExchangeProposal.findOneAndUpdate({ _id: proposalId, status: 'PENDING_APPROVAL', execution_lock: null }, { $set: { status: 'EXECUTING', execution_lock: lockUuid } })`. If `null`, inspect existing status and return `409 Conflict` / idempotent `400 Bad Request`.
   - Execute **Phase 1**: Deallocate active `RoomAllocation` records (`$set: { is_active: false, released_at: now }`) for every cycle participant (sorted deterministically by `student` string ID).
   - Execute **Phase 2**: Create new active `RoomAllocation` documents assigning each participant to `proposed_bed`, guarded by MongoDB unique partial indexes (`bed` + `student`).
   - Any invariant violation aborts the transaction cleanly and rolls back all Phase 1/2 mutations, leaving `execution_lock` cleared and allocations untouched!

---

## 4. Data Migration & Verification Strategy

1. **CLI Seed & Pipeline Scripts (`backend/src/scripts/`)**:
   - Ported `seedDemoData.js`, `provisionSuperAdmin.js`, and `activateFullPipeline.js` (`npm run seed`, `npm run provision:superadmin`, `npm run activate:pipeline`) for reproducible development/staging environments.
2. **PostgreSQL -> MongoDB Real Data Migrator (`backend/src/scripts/migratePostgresToMongo.js`)**:
   - Extracts all domain tables from legacy Django PostgreSQL (`users`, `hostels`, `blocks`, `rooms`, `beds`, `policy_rules`, `authorized_identities`, `authorized_students`, `authorized_wardens`, `allocations`, `exchange_requests`, `exchange_proposals`, `proposal_participants`, `approvals`, `transfer_records`, `notifications`, `audit_entries`) without hardcoded credentials (`PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, or `--input=<dump.json>`).
   - Remaps relational `bigint` IDs to MongoDB `ObjectId` references, preserves legacy Django `pbkdf2_sha256$` password hashes (verified natively in `User.js` and transparently upgraded to `bcrypt` cost 12 upon login), and reconciles orphaned identity statuses cleanly.
   - **Verified Execution:** Tested end-to-end in `tests/migrationScript.test.js` and executed against local `hostel_exchange` -> `hostel_exchange_dev`, migrating `3` hostels (`BH1`, `GH1`, `BH2`), `5` blocks, `31` rooms, `62` beds, `1` Super Admin user, `7` authorized identities, `4` authorized students, `1` authorized warden, `12` policies, `1` proposal, `1` approval, and `294` audit entries.
