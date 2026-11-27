# Phase 1 — Backend Foundation: what shipped

Status: **complete and verified** · commit range: `v0-legacy` → Phase 1 HEAD · reviewed before Phase 2 begins.

Scope from the approval: database, versioned migrations, applied schema, seeded plans, ₹500 admission fee,
secure owner authentication, staff authentication with the capability model, member management API, duplicate
detection, audit log — plus tests for all of it.

---

## 1. Delivered against the brief

| # | Requirement | Where it lives | Verified by |
|---|---|---|---|
| 1 | SQLite initialisation (WAL, FK on, `synchronous=FULL`, busy timeout) | `server/src/db/index.js` | `migrations.test.js`, live `PRAGMA` check |
| 2 | Version-controlled migrations | `db/migrate.js`, `db/migrations/001_init.sql` | `migrations.test.js` (10 tests) |
| 3 | Apply the validated `docs/schema.sql` | `001_init.sql` is the same DDL | `migrations.test.js` — object-for-object equality with `docs/schema.sql` |
| 4 | Seed plans 1M ₹600 · 3M ₹1,500 · 6M ₹2,000 · 1Y ₹3,500 | `db/seed.js` | `migrations.test.js`, live `GET /plans` |
| 5 | ₹500 admission fee configured | `settings.billing.admission_fee_paise = 50000` + once-per-member index | `schema-constraints.test.js` |
| 6 | Secure owner authentication | `services/auth.service.js`, `lib/password.js` | `auth.test.js` (12 tests) |
| 7 | Staff authentication + capability model | `capabilities.js`, `middleware/auth.js` | `permissions.test.js` (8 tests) |
| 8 | Member management API | `routes/members.routes.js`, `services/members.service.js` | `members.test.js` (12 tests) |
| 9 | Duplicate member detection | service + DB uniqueness | `members.test.js`, `schema-constraints.test.js` |
| 10 | Audit log | `repositories/audit.repo.js`, `services/audit.service.js` | `audit.test.js` (8 tests) |

---

## 2. Database structure

```
TABLE (10)     users  sessions  members  plans  subscriptions  payments
               audit_log  settings  sequences  schema_migrations
INDEX (20)     member lookup (code/mobile/name/status), subscription period + expiry,
               payment by member/date/subscription, audit by entity/time, sessions,
               uq_sub_admission_once, uq_pay_client_ref
TRIGGER (9)    immutability: member_code, join_date, subscription period+money,
               payment money; deletion bans on members/subscriptions/payments;
               append-only audit (no UPDATE, no DELETE)
VIEW (2)       v_subscription_money (owed vs paid vs balance vs settlement)
               v_member_current   (member + latest non-cancelled subscription)
```

Connection PRAGMAs, confirmed on the live file: `journal_mode=wal`, `foreign_keys=1`, `synchronous=2` (FULL).

Sample after a real run (`pnpm migrate`, two accounts, one member):

```
users 2 · members 1 · plans 4 · subscriptions 0 · payments 0
audit_log 3 · settings 9 · sessions 2 · schema_migrations 1
```

`schema_migrations` records `(version, name, checksum, applied_at)`; re-running the migrator returns
`applied: [], skipped: [1]`, and a changed applied migration aborts with a checksum-mismatch error.

---

## 3. API surface (Phase 1)

All responses use the envelope from `docs/API.md`. Mutations require the `X-Requested-With: XMLHttpRequest`
header (CSRF). Every error carries a stable `code`, a human message and a `requestId`.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/v1/health` | public | liveness + db + schema version |
| POST | `/api/v1/auth/login` | public (rate-limited) | start session |
| POST | `/api/v1/auth/logout` | authenticated | revoke session |
| GET | `/api/v1/auth/me` | authenticated | identity + capability map |
| POST | `/api/v1/auth/password` | authenticated | change own password |
| GET | `/api/v1/auth/sessions` | authenticated | own active sessions |
| DELETE | `/api/v1/auth/sessions/:id` | authenticated | revoke a session |
| GET | `/api/v1/members` | `members.read` | search / filter / paginate |
| POST | `/api/v1/members` | `members.write` | register a member |
| GET | `/api/v1/members/:id` | `members.read` | member + derived status + dues |
| PATCH | `/api/v1/members/:id` | `members.write` | edit profile fields |
| POST | `/api/v1/members/:id/archive` | `members.archive` | archive with reason |
| POST | `/api/v1/members/:id/restore` | `members.archive` | restore |
| GET | `/api/v1/members/next-code` | `members.read` | suggested next Member ID |
| GET | `/api/v1/members/check-code` | `members.read` | is this code free? |
| GET | `/api/v1/gate/lookup` | authenticated | the counter lookup |
| GET | `/api/v1/plans` | `plans.read` | seeded catalogue |
| GET | `/api/v1/settings` | `settings.read` | gym / billing settings |
| PATCH | `/api/v1/settings` | `settings.write` | owner-only settings change |
| GET | `/api/v1/users` | `users.write` | staff accounts |
| POST | `/api/v1/users` | `users.write` | create account |
| PATCH | `/api/v1/users/:id` | `users.write` | rename / role / disable |
| POST | `/api/v1/users/:id/password` | `users.write` | reset a password |
| GET | `/api/v1/audit` | `audit.read` | audit trail with filters |

Not yet present (Phase 4/5): subscription assignment and renewal, payments, receipts, reports, import/export.
`POST /members` deliberately accepts member fields only — sending `subscription` is rejected by the strict
schema rather than silently ignored.

### Member view returned by the API

```json
{
  "data": {
    "member": { "id": 1, "member_code": "7637", "name": "Seralathan A", "status": "active", "join_date": "2026-11-27", "...": "..." },
    "subscription": null,
    "status": "no_plan",
    "days_remaining": null,
    "allowed_in": false,
    "outstanding_paise": 0,
    "flags": { "archived": false, "has_dues": false, "admission_paid": false }
  }
}
```

The status/days/dues fields are computed server-side from subscription rows. A test inserts subscription and
payment rows directly and confirms the view flips to `active` (30 days left) → `expiring` (2 days left) →
`expired`, without any stored status column changing.

---

## 4. Authentication and authorisation as built

**Passwords** — scrypt (N=2^15, r=8, p=1), 16-byte random salt, self-describing hash
(`scrypt$N$r$p$salt$key`) so parameters can be raised later and hashes upgraded on next login. Policy: ≥10
characters, blocked if it equals the email/name or is on a small blocklist. Verified with `timingSafeEqual`.

**Sessions** — 32-byte random token, cookie `regym_sid` (`HttpOnly; Secure` in production; `SameSite=Lax`).
The database stores only `sha256(token)`. Idle timeout = ¼ of TTL (42 h of a 7-day session), absolute 7 days,
revocable individually, on password change, and on account deactivation. An unknown email is verified against a
dummy hash so response timing cannot enumerate accounts.

**Lockout** — 5 failed attempts → 15-minute lock, per account, plus a 5-per-15-minute per-IP+email login rate
limiter and a 300-per-minute API limiter. Every failure is audited (the attempted password never is).

**Authorisation** — a capability matrix in code (`server/src/capabilities.js`); each route declares the
capability it needs; the check runs on the server from the session's user, never from client input. The client
receives the same map from `/auth/me` to hide controls, but tests prove that forging headers or adding a `role`
field to a request body changes nothing.

| Capability | owner | staff |
|---|:--:|:--:|
| members.read / members.write / gate.lookup | ✓ | ✓ |
| members.archive (archive + restore) | ✓ | ✗ |
| plans.read / settings.read | ✓ | ✓ |
| settings.write / users.write / audit.read | ✓ | ✗ |
| subscriptions.write *(Phase 4)* | ✓ | ✓ |
| subscriptions.cancel, payments.void *(Phase 4)* | ✓ | ✗ |
| reports.revenue, import, export *(Phase 4/5)* | ✓ | ✗ |

**Transport** — CSP (`default-src 'self'`, no third-party scripts), HSTS in production, `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, permissions policy, `X-Powered-By` removed,
request-id on every response, 100 kB JSON limit.

---

## 5. Audit trail

Written **in the same transaction** as the change: `member.create`, `member.update` (changed fields only),
`member.archive`, `member.restore`, `user.create`, `user.update`, `user.password_changed`,
`user.password_reset`, `user.session_revoked`, `settings.update`, `auth.login`, `auth.login_failed`.
Each row stores the actor snapshot (`owner: Gym Owner <email>`), action, entity, entity id, before/after JSON
and IP. `UPDATE` and `DELETE` on the table are refused by triggers.

---

## 6. Tests

```
pnpm test       105 tests, 105 pass, ~18 s
pnpm test:tz    105 × 3 timezones (Asia/Kolkata, UTC, America/New_York) — all pass
```

| File | Tests | Proves |
|---|---:|---|
| `dates.test.js` | 14 | expiry maths incl. leap years and month-end clamping; the legacy "today" rule; timezone independence; status boundaries; paise formatting |
| `migrations.test.js` | 10 | fresh init, version tracking, idempotent re-run, drift detection, rollback on failure, seed idempotency, price edits survive redeploys, **schema equals the reviewed design** |
| `schema-constraints.test.js` | 30 | the 28 design assertions, re-run against the migrated database, plus generated totals and the money view |
| `auth.test.js` | 12 | login, cookie flags, hashed tokens at rest, uniform errors, lockout, logout revocation, absolute + idle expiry, password change, CSRF, rate limiting |
| `permissions.test.js` | 8 | staff can run the counter but cannot archive, void, see revenue, read audit, manage users; owner can; last-owner guard; deactivation revokes sessions |
| `members.test.js` | 12 | create/fetch/edit/archive/restore, duplicate code (case-insensitive) and duplicate mobile (warn vs strict), field-level validation, search/filter/pagination/sort allowlist, gate lookup, derived status + dues |
| `audit.test.js` | 8 | attributable rows, before/after, archive/restore/admin audited, login success+failure, filtering/paging, immutability via API |
| `backup.test.js` | 7 | consistent snapshot, verification (integrity, FK, counts, money), later writes excluded, restore round-trip, stale WAL removal, failure modes |
| `health.test.js` | 4 | health payload, security headers, error envelope for unknown routes, malformed JSON |

The 28 design assertions are also still run directly against `docs/schema.sql`
(`python docs/validate_schema.py docs/schema.sql` → `ALL CHECKS PASSED`).

Fixtures use a real HTTP server over a temporary database with an injectable clock, so time-travel tests
(the orange/red transitions) exercise the same code path as production.

---

## 7. Operational scripts

```bash
pnpm migrate          # idempotent, version-tracked, seeds reference data
pnpm create-owner     # password read from the terminal (hidden) or stdin, never argv
pnpm backup           # VACUUM INTO + verification; exits non-zero on failure
pnpm start            # validate config → open db → migrate → seed → listen
pnpm test / test:tz
```

Verified end-to-end on a real database file: migrate (applied [1]), migrate again (skipped [1]), two accounts
created, server booted, health `ok`, login issued a hardened cookie, member 7637 registered, gate lookup
returned `no_plan`, duplicate attempt returned `409`, plans returned the four prices, audit listed the
`member.create` and two `auth.login` rows, and a backup verified with matching counts and money total.

---

## 8. Deviations from the approved design (all documented as ADRs)

| Decision | Approved | Built | Why | ADR |
|---|---|---|---|---|
| SQLite driver | `better-sqlite3` | `node:sqlite` (Node 24) | no native build, no node-gyp on the deploy host | [0009](<adr/0009-minimal-dependency-posture.md>) |
| Password hashing | argon2id | scrypt via `node:crypto` | OWASP-acceptable, zero native dependencies | 0009 |
| Middleware | helmet, pino, express-rate-limit, cookie-parser | hand-written + tested | fewer packages, explicit behaviour, each has tests | 0009 |
| Test runner | vitest + supertest | `node:test` + real HTTP | no dev dependencies, tests the real socket | 0009 |
| Expiry examples in `DATA-MODEL.md` | one day shorter than legacy | legacy-exact (inclusive) | implementation revealed the doc was off by one day; corrected and locked by tests | — |
| `pnpm` layout | default (isolated) | `nodeLinker: hoisted` | Windows junctions did not resolve under a restricted token | — |

Runtime dependency count: **2** (`express`, `zod`).

---

## 9. Known limitations (deliberate, for the next phases)

1. **No subscriptions or payments yet.** The tables, constraints, views and derived status are live, but nothing
   creates a subscription until Phase 4. Every member therefore shows `no_plan`. The read model is already
   proven against inserted rows.
2. **No web UI.** Phase 2. `GET /` returns a JSON notice saying so.
3. **No import/export.** The Excel importer and exports are Phase 5/6.
4. **No reports.** `/reports/*` endpoints are Phase 5.
5. **Receipt numbering sequence** exists but is unused until payments arrive (Phase 4).
6. **Rate limiting is in-memory**, which is correct for the single-process design (ADR-0002/0003) and would need
   shared storage if the app ever scaled out.
7. **No password-reset-by-email** (no mail server in scope). The owner resets staff passwords; a lost owner
   password is recovered on the host with `pnpm create-owner` after removing the account row — see the runbook.
8. **Tests run with `--test-isolation=none`** because the sandbox blocks the runner's child-process pipes. On a
   normal machine isolation can be re-enabled for parallel execution; the suite is isolation-safe either way.
9. **No CI pipeline yet** (Phase 6). Tests are run manually and reported.
10. **`var/` is git-ignored** and holds the database and backups; deploying requires a persistent volume
    (documented in `ARCHITECTURE.md` §8).

---

## 10. Phase 1 acceptance checklist

- [x] Fresh database initialises from migrations alone
- [x] Migrations are version-tracked, re-runnable, and reject post-hoc edits
- [x] The migrated schema is object-identical to the reviewed `docs/schema.sql`
- [x] No database constraint or trigger was weakened (28 assertions still pass)
- [x] 4 plans and the ₹500 admission fee are seeded, and re-seeding does not overwrite edits
- [x] Owner can authenticate; staff can authenticate with a narrower capability set
- [x] Authorisation is enforced server-side (forged role/header tests pass)
- [x] Member create/read/update/archive/restore work with field-level validation
- [x] Duplicate Member ID is blocked; duplicate mobile warns (or blocks when asked)
- [x] Every important write is audited, and the audit trail is append-only
- [x] Parameterised SQL only (no string-built queries; sort fields are an allowlist)
- [x] Passwords are memory-hard hashed; sessions are hashed at rest and revocable
- [x] Backup produces a verified, restorable snapshot; restore is tested
- [x] All tests pass under three timezones
- [x] No secrets, no production data, and no call to the legacy Apps Script endpoint
