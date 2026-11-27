# Technical Architecture — v1

Stack as approved: **React + Vite · Tailwind · Node.js + Express · SQLite · REST · secure owner login ·
cloud hosting with persistent storage and HTTPS.**

Companion documents: [`DATA-MODEL.md`](<DATA-MODEL.md>) · [`API.md`](<API.md>) · [`WORKFLOWS.md`](<WORKFLOWS.md>) ·
[`DECISIONS-AND-QUESTIONS.md`](<DECISIONS-AND-QUESTIONS.md>) · [`adr/`](<adr/README.md>)

> **Implementation note (Phase 0):** the dependency choices below were revised before coding began — SQLite is
> `node:sqlite`, hashing is `scrypt`, and the HTTP plumbing is hand-rolled, leaving `express` + `zod` as the only
> runtime dependencies. See [ADR-0009](<adr/0009-minimal-dependency-posture.md>), which supersedes the affected lines
> in §3, §5, §8, §11 and §12.

---

## 1. Principles

1. **One deployable process.** Express serves the API *and* the built SPA, on one origin. No CORS, no separate
   CDN, no environment where cookies work in dev and fail in production.
2. **The database is the only source of truth.** No shadow state in `localStorage`, no client-side
   recomputation of money. The UI displays what the API says.
3. **Rules live in one place.** Domain functions (dates, money, status) are pure and unit-tested; services
   enforce invariants inside transactions; the DB enforces what it can (see DATA-MODEL §6).
4. **Small surface, honest complexity.** No ORM, no GraphQL, no microservices, no queues. A gym has one counter.
5. **Nothing is deleted.** Archive, cancel, void. The register is a legal-ish record.
6. **Every phase is shippable and testable on its own.**

---

## 2. System context

```
                                    HTTPS (443), Caddy + Let's Encrypt
┌──────────────────────────────────────────────────────────────────────────────────┐
│  Single cloud host / VM                                                          │
│                                                                                  │
│   ┌──────────────────────┐        ┌──────────────────────────────────────────┐   │
│   │  Express (Node 20+)  │        │  SQLite (WAL)  var/data/regym.db         │   │
│   │  /api/v1/*           │◄──────►│  + nightly .backup → offsite             │   │
│   │  serves web/dist     │        └──────────────────────────────────────────┘   │
│   └──────────┬───────────┘                          │                            │
│              │                                       │ pg_dump-equivalent dump    │
│              │                                        ▼                           │
│   ┌──────────▼───────────┐                    ┌──────────────┐                   │
│   │ React SPA (built)    │                    │ Object store │  backups, xlsx    │
│   │ router + fetch layer │                    │ (S3/B2)      │  exports, photos  │
│   └──────────────────────┘                    └──────────────┘                   │
└──────────────────────────────────────────────────────────────────────────────────┘
        ▲
        │  browser (owner laptop/phone, staff phone)
        │  + WhatsApp share sheet for receipts (no server round-trip needed)
```

There is **no** dependency on Google Sheets or Apps Script at runtime. The Sheet is touched exactly once, at
cutover, with explicit approval (`WORKFLOWS.md` §9).

---

## 3. Repository layout

```
.
├─ docs/                       # design artifacts (this set)
├─ server/
│  ├─ src/
│  │  ├─ server.js             # listen, graceful shutdown, signal handling
│  │  ├─ app.js                # express app, middleware order, route mounting
│  │  ├─ config.js             # env parsing + validation (fail fast)
│  │  ├─ db/
│  │  │  ├─ index.js           # connection, PRAGMAs, transaction helper
│  │  │  ├─ migrate.js         # runner: schema_migrations, up-only, checksum
│  │  │  ├─ migrations/001_init.sql
│  │  │  └─ seed.js            # plans + settings (idempotent)
│  │  ├─ domain/               # PURE. no express, no db, no clock, no env
│  │  │  ├─ dates.js           # civil dates, addMonthsClamped, diffDays, todayIn(tz)
│  │  │  ├─ money.js           # paise helpers, formatINR
│  │  │  ├─ period.js          # end_date from plan/custom, overlap test
│  │  │  └─ status.js          # active|expiring|expired|no_plan|cancelled
│  │  ├─ repositories/         # the only place SQL is written
│  │  │  ├─ members.repo.js
│  │  │  ├─ subscriptions.repo.js
│  │  │  ├─ payments.repo.js
│  │  │  ├─ plans.repo.js
│  │  │  ├─ users.repo.js
│  │  │  ├─ sessions.repo.js
│  │  │  ├─ audit.repo.js
│  │  │  └─ reports.repo.js
│  │  ├─ services/             # business workflows + transactions
│  │  │  ├─ auth.service.js
│  │  │  ├─ members.service.js
│  │  │  ├─ subscriptions.service.js   # register, renew, cancel
│  │  │  ├─ payments.service.js        # record, void, receipt text
│  │  │  ├─ dashboard.service.js
│  │  │  ├─ reports.service.js
│  │  │  ├─ import.service.js
│  │  │  └─ audit.service.js
│  │  ├─ routes/
│  │  │  ├─ auth.routes.js  members.routes.js  subscriptions.routes.js
│  │  │  ├─ payments.routes.js  plans.routes.js  reports.routes.js
│  │  │  ├─ dashboard.routes.js  gate.routes.js  settings.routes.js
│  │  │  ├─ users.routes.js  import.routes.js  health.routes.js
│  │  │  └─ index.js
│  │  ├─ middleware/
│  │  │  ├─ auth.js            # requireAuth, requireRole
│  │  │  ├─ validate.js        # zod schema per route
│  │  │  ├─ csrf.js  rateLimit.js  requestId.js
│  │  │  └─ errorHandler.js
│  │  └─ lib/
│  │     ├─ errors.js          # AppError + code catalogue
│  │     ├─ logger.js          # pino, PII-redacting
│  │     ├─ excel.js           # exceljs read/write
│  │     └─ receipt.js         # receipt text + wa.me link builder
│  ├─ test/                    # vitest (unit) + supertest (api)
│  └─ scripts/                 # create-owner.mjs, backup.mjs, restore.mjs, import-legacy.mjs
├─ web/
│  ├─ src/
│  │  ├─ main.jsx  app/App.jsx  app/router.jsx  app/providers.jsx
│  │  ├─ lib/api.js            # fetch wrapper: CSRF, 401 redirect, error normalisation
│  │  ├─ lib/format.js         # paise → ₹, date display, status colours
│  │  ├─ components/ui/*       # Button, Input, Select, Modal, Table, Badge, Card,
│  │  │                        # Stat, EmptyState, Skeleton, Toast, ConfirmDialog, Pagination
│  │  ├─ features/
│  │  │  ├─ auth/  dashboard/  gate/  members/  subscriptions/  payments/
│  │  │  ├─ reports/  settings/  import/
│  │  └─ styles/index.css      # Tailwind layers + design tokens
│  ├─ tailwind.config.js       # tokens: zinc + lime identity preserved
│  └─ vite.config.js           # dev proxy /api → :3000, build → web/dist
├─ var/                        # runtime data (git-ignored): data/, backups/, uploads/, logs/
├─ .env.example
└─ package.json                # npm workspaces: server, web
```

**Dependency rule (enforced by review + lint import rules):**

```
routes ──► services ──► repositories ──► db
              └──────► domain (pure)      ▲
middleware ─────────────────────────────┘
```

`domain/` imports nothing from the project. `repositories/` never import services or routes. This is what makes
the date/money rules testable in microseconds and the SQL swappable for PostgreSQL later.

---

## 4. Request lifecycle

```
HTTP → requestId → helmet → rateLimit → cookie parse → auth → csrf → zod validate
     → route handler → service (transaction) → repository (SQL) → JSON envelope
     → errorHandler (AppError → code/status) → structured log line
```

Response envelope:

```json
// success (single)
{ "data": { ... } }

// success (list)
{ "data": [ ... ], "meta": { "page": 1, "pageSize": 25, "total": 231, "totalPages": 10 } }

// error
{ "error": { "code": "PERIOD_OVERLAP", "message": "This period overlaps the member's current plan (until 26-Dec-2026).",
             "fields": { "start_date": "overlaps" }, "requestId": "01HC…" } }
```

Rules: no stack traces or SQL in responses; `requestId` shown to the user for support; every 4xx is a typed
`AppError` code (`API.md` §4), never a bare string.

---

## 5. Authentication and session management

| Aspect | Decision |
|---|---|
| Credential | email + password, argon2id (`memoryCost 19456 KiB, timeCost 2, parallelism 1`) — **implemented as scrypt** per [ADR-0009](<adr/0009-minimal-dependency-posture.md>) |
| Session | server-side row in `sessions`; cookie `regym_sid` = 32-byte random, base64url |
| Cookie flags | `HttpOnly; Secure; SameSite=Lax; Path=/` — inaccessible to JS, not sent cross-site |
| Storage of token | only `sha256(token)` in the DB, so a DB read cannot be replayed |
| Idle timeout | 8 h (rolling `last_seen_at`) |
| Absolute lifetime | 7 days, then re-login |
| Logout | row `revoked_at`, cookie cleared |
| Brute force | 5 failures → 15 min lock (`failed_attempts`, `locked_until`), plus 5/15min per IP rate limit |
| Password policy | ≥ 10 chars, not equal to email, checked against a small blocklist; no forced rotation |
| Owner bootstrap | `npm run create-owner -- --email … --name …` (prompts for password, never a CLI arg) |
| Password reset | owner can reset a staff password; nobody can reset the owner but the owner (CLI fallback on the host) |
| Session review | owner sees active sessions and can revoke them (`/settings/sessions`) |
| CSRF | `SameSite=Lax` + required `X-Requested-With: XMLHttpRequest` on mutating calls + `Origin` must equal `APP_ORIGIN` |
| Transport | HTTPS only; HSTS via Caddy; `trust proxy` set so `req.ip` is real |

Authorisation is role-based, evaluated server-side on every request:

| Capability | owner | staff |
|---|:--:|:--:|
| Gate lookup / member profile | ✓ | ✓ |
| Create / edit member | ✓ | ✓ |
| Archive / restore member | ✓ | ✗ |
| Create / renew subscription | ✓ | ✓ |
| Cancel subscription, backdate override | ✓ | ✗ |
| Record payment, share receipt | ✓ | ✓ |
| Void payment | ✓ | ✗ |
| Daily collection report | ✓ | ✓ |
| Pending-dues list, active / expired lists | ✓ | ✓ |
| Revenue, admissions & monthly-revenue reports | ✓ | ✗ |
| Excel import / export | ✓ | ✗ |
| Plans, settings, users, audit log | ✓ | ✗ |

Staff being able to *see* pending dues (so they can collect) but not total revenue is deliberate. If the owner
disagrees, it is a one-line matrix change (`DECISIONS-AND-QUESTIONS.md` Q7).

---

## 6. Date and timezone handling (Asia/Kolkata)

The legacy timezone bug (a UTC timestamp compared against a local date) exists because two representations were
mixed. v1 keeps them deliberately separate:

| Kind | Representation | Columns | Never |
|---|---|---|---|
| Business day | `TEXT 'YYYY-MM-DD'`, no zone | `start_date`, `end_date`, `join_date`, `paid_on`, `dob` | converted to a `Date` with a zone |
| Instant | `TEXT 'YYYY-MM-DDTHH:mm:ss.sssZ'`, UTC | `created_at`, `updated_at`, `cancelled_at`, `voided_at`, `at`, `expires_at` | truncated to a local day for reporting |

Rules:

1. **Today is always computed in the app**, never in SQL:
   `todayISO() = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())`.
   SQLite `date('now')` is UTC and is **banned** in queries (lint-greppable).
2. Date arithmetic (`+1 day`, `+N months with clamping`) is done on `{y,m,d}` integers in `domain/dates.js` —
   no `new Date('2026-11-27')` parsing (which is UTC-midnight and shifts a day in some zones), no DST math.
3. `days_remaining` is a **calendar-day difference** between two civil dates, not a millisecond division.
   (The legacy `Math.round(ms/86400000)` is why "days left" could be off by one.)
4. Reports group by `paid_on` / period dates — business days — never by `created_at`.
5. The whole test suite runs three times: `TZ=UTC`, `TZ=Asia/Kolkata`, `TZ=America/New_York`. Results must be
   identical. That single job is the regression test for D-04.

The server's OS timezone is irrelevant to correctness; it is set to `Asia/Kolkata` on the host only so that
log timestamps read naturally.

---

## 7. Money handling

* Transported and stored as **integer paise**; never float, never string decimals, never `parseFloat` on input.
* The API rejects non-integer or negative amounts with `422 INVALID_AMOUNT`.
* The client converts at the edge only: `₹` input → `Math.round(value * 100)`, display → `formatINR(paise)`.
* One formatter in `domain/money.js`; the server uses it to render receipt text so the WhatsApp message and
  the UI can never disagree.
* `discount_paise ≤ price_paise` is a CHECK constraint; `total_paise` is generated, so no code path can write a
  wrong total.
* Rounding never happens on stored values — only in display.

---

## 8. SQLite in production: configuration, limits and the honest trade-off

Connection PRAGMAs (set once per connection in `db/index.js`):

```sql
PRAGMA journal_mode = WAL;      -- readers never block the single writer
PRAGMA synchronous = FULL;      -- durability over speed; the ledger matters more than 2 ms
PRAGMA foreign_keys = ON;       -- off by default in SQLite; must be per connection
PRAGMA busy_timeout = 5000;
PRAGMA wal_autocheckpoint = 1000;
```

* **One Node process, one writer.** All writes go through the in-process `node:sqlite` driver (synchronous, same
  engine; ADR-0009). This is the correct shape for a gym counter: a handful of staff, a few hundred writes a day.
* **Do not scale horizontally.** Two Node processes on the same SQLite file is out of scope; if that need
  appears, that is the signal to move to PostgreSQL (§11), not to add a second writer.
* **Persistent disk is mandatory.** Serverless platforms with ephemeral filesystems (typical Vercel/Netlify
  functions) cannot host this. The DB file, its `-wal`/`-shm` sidecars, uploads and backups must sit on a
  persistent volume.
* **Never copy the live file** for backup (a copy during a write can be torn). Always use the `.backup` API /
  `sqlite3 .backup`, or Litestream.
* **Write transactions only for multi-statement workflows** (`BEGIN IMMEDIATE … COMMIT`), kept short. No
  transaction wraps an HTTP call — there are no HTTP calls in the server at all.
* **Expected size:** ~1 KB per member-year ⇒ a 1,000-member gym for 10 years is a few tens of MB. SQLite is
  nowhere near a limiting factor; operational simplicity is the entire point.

**The trade-off, stated plainly:** SQLite buys zero-ops, single-file backups, and trivially reproducible local
development, at the cost of single-writer concurrency and no built-in replication/HA. For one gym with ≤ 5
concurrent users, that cost is zero in practice. It stops being zero at multi-branch, > ~50 sustained writers,
or a requirement for 24/7 multi-region failover — see §11.

---

## 9. Backup and recovery

| Item | Value |
|---|---|
| What | `var/data/regym.db` (+ WAL), `var/uploads/` (member photos), `.env` (in a password manager, not in backups) |
| Method | `sqlite3 app.db ".backup tmp.db"` → `gzip` → `age` encrypt → offsite |
| Schedule | nightly **01:30 IST** (`systemd timer` / cron) + on-demand before any migration or import |
| Local retention | 14 daily |
| Offsite retention | 30 daily, 12 monthly |
| Offsite target | S3/B2 bucket, private, server-side encryption, versioning + object lock |
| Verification | each backup is opened and `PRAGMA integrity_check` + row counts must match live; failure alerts |
| RPO | ≤ 24 h (≈ 0–10 s if Litestream continuous replication is enabled — recommended, cheap) |
| RTO | ~30 min: provision host → install Node → restore DB → `npm run migrate` → start service |
| Restore drill | quarterly, on a scratch host, from the *offsite* copy, timed and recorded in `docs/RUNBOOK.md` |
| Migration safety | before every `migrate`, an automatic pre-migration `.backup` is taken and its path logged |

Documented restore runbook (Phase 1 deliverable, `docs/RUNBOOK.md`):

```
1. systemctl stop regym
2. gunzip -c /backups/regym-2026-11-27.db.gz | age -d -i key.txt > /var/data/regym.db
3. rm -f /var/data/regym.db-wal /var/data/regym.db-shm
4. sqlite3 /var/data/regym.db "PRAGMA integrity_check;"   # must print 'ok'
5. npm run migrate --workspace server                    # idempotent
6. systemctl start regym && curl -fsS https://gym.example.com/api/v1/health
7. spot-check: member count, today's collection, last receipt number
```

**Litestream** (optional, recommended): streams WAL to object storage continuously; recovery is
`litestream restore`. It reduces RPO from 24 h to seconds for a few dollars a month, without changing a line of
application code.

---

## 10. Deployment

* **Host:** one small VM or a container host with a volume. Recommended in order: (a) Hetzner/VPS + Caddy,
  (b) Fly.io with a volume, (c) Render with a persistent disk. Nothing that loses the filesystem on deploy.
* **Process:** `node server/src/server.js` under `systemd` (or the platform's process manager), restart on
  failure, graceful SIGTERM (stop accepting, `db.close()`).
* **TLS:** Caddy reverse proxy with automatic Let's Encrypt; HTTP → HTTPS redirect; HSTS.
* **Build:** `npm ci && npm run build --workspace web && npm test` then deploy; the server serves `web/dist`
  with immutable asset caching and `index.html` no-cache.
* **Config:** `.env` only (`PORT`, `APP_ORIGIN`, `DATABASE_PATH`, `SESSION_TTL_HOURS`, `COOKIE_SECURE`,
  `TZ=Asia/Kolkata`, `BACKUP_DIR`). Validated at boot; the process refuses to start with missing production
  secrets. No secret is ever shipped to the client.
* **Health:** `GET /api/v1/health` → `{ status, version, db: 'ok', migrations: 1 }` for uptime monitoring.
* **Logs:** pino JSON to stdout → journald; rotation handled by the host. Request id on every line.
* **Deploy cadence:** Phase 1 onwards, every phase ships behind the same one-command deploy; no manual SQL on
  production except `npm run migrate`.

---

## 11. Path to PostgreSQL (when, why, how)

**Trigger conditions** (any one): a second branch, sustained > ~50 concurrent writers, a managed-HA
requirement, a reporting/BI tool needing live connection, or staff outside the gym using the app heavily.

**What ports cleanly:** types (`INTEGER`, `TEXT`, `DATE`), money (bigint paise), all CHECK constraints, partial
unique indexes, views, and the entire service/route layer — because SQL lives only in `repositories/`.

**What must change:**

| SQLite | PostgreSQL |
|---|---|
| `INTEGER PRIMARY KEY` (rowid) | `GENERATED ALWAYS AS IDENTITY` |
| `TEXT` dates + `GLOB` date checks | `DATE` + `CHECK (start_date <= end_date)` |
| Generated column `VIRTUAL` | `GENERATED ALWAYS AS (…) STORED` |
| `COLLATE NOCASE` unique | `citext` or `UNIQUE (lower(code))` |
| Append-only triggers | same triggers in PL/pgSQL (or `REVOKE UPDATE` grants) |
| `better-sqlite3` sync API | `pg` + async — **the real work**: every repository method becomes async |
| (current driver is `node:sqlite`, ADR-0009) | same change: `DatabaseSync` → `pg` Pool |
| `.backup` | `pg_dump` / managed PITR |

**Estimated effort:** 2–4 days for the repository swap + data migration script + full test re-run. Mitigation
now: keep repository signatures Promise-friendly (`await` even though `better-sqlite3` is synchronous) so the
call sites don't change. This is a small, deliberate cost paid up front.

**Data migration:** `sqlite3 .dump` is not the bridge; a one-off Node script reads both DBs schema by schema and
inserts in FK order (users → members → plans → subscriptions → payments → audit), then compares row counts and
`SUM(total_paise)`/`SUM(amount_paise)` before cutover.

---

## 12. Other trade-offs, recorded

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Language (server) | JavaScript (ESM) + JSDoc + zod runtime validation | TypeScript | No build step, no source maps in production, faster to review; zod gives the runtime guarantees that matter for untrusted input. TS is the documented upgrade path if the codebase outgrows JSDoc |
| Build tool | Vite | Keeping browser Babel | 1.4 MB of CDN scripts + in-browser compile is a dev-only hack; Vite is the same React |
| Styling | Tailwind, compiled | `cdn.tailwindcss.com` | Runtime JIT in production; no token control; slow first paint |
| DB access | hand-written SQL in `repositories/`, driver behind one module (`node:sqlite`, see ADR-0009) | Prisma/Drizzle/TypeORM | No codegen, no migration surprises, full control of constraints/triggers; SQL is confined to `repositories/` |
| Auth | Server-side sessions + cookie | JWT in `localStorage` | XSS-exfiltratable, unrevocable; the gym has no need for stateless tokens |
| Data fetching | Small `api.js` + `useAsync` hook | React-Query/SWR/Redux | Two list screens and five forms do not need a cache library; one dependency fewer to keep updated |
| XLSX | `exceljs` on the server | `xlsx` (SheetJS npm) | npm `xlsx` is stale/CE-licensed for the new builds; `exceljs` is maintained and writes styled reports |
| Routing | `react-router-dom` | Hand-rolled hash router | Cheap, standard, and the app has 7 real routes |
| Validation | `zod` per route | Manual if/else | One dependency replaces hundreds of lines of unverifiable checks, and produces the `422` field map |
| Money | integer paise | decimal strings / float | See §7 |

Dependency budget (runtime): `express` and `zod` — that is the whole list. Everything else the app needs (SQLite,
scrypt, cookies, CSRF, rate limiting, logging, the test runner) comes from Node 24 itself; see
[ADR-0009](<adr/0009-minimal-dependency-posture.md>) for the reasoning and the reversal cost.

---

## 13. Security checklist (verified per phase)

- [ ] HTTPS only, HSTS, secure cookies, no mixed content
- [ ] Passwords argon2id; no password in logs, audit `before/after`, or URLs
- [ ] Session tokens hashed at rest; logout revokes; expiry enforced server-side
- [ ] Role checked on the server for every mutating route (never only in the UI)
- [ ] zod validation on every body/query/param; no mass assignment (explicit field picks)
- [ ] Parameterised SQL only (no string interpolation into queries — greppable rule)
- [ ] CSRF: SameSite=Lax + custom header + Origin check
- [ ] Rate limits: login, global, import
- [ ] `helmet` defaults + explicit CSP (self only; no CDN in v1 — this also removes the CDN supply-chain risk
      the legacy page had)
- [ ] No PII in logs (log `member_id`, never name/mobile); no PII in error messages
- [ ] Backups encrypted offsite; DB and `.env` excluded from the repo and from exports
- [ ] `npm audit` clean at each phase gate; dependencies pinned via lockfile
- [ ] Least privilege on the host: dedicated unprivileged user, no root Node process, DB file `0600`
- [ ] No call to the legacy Apps Script endpoint without explicit written approval (project rule)

---

## 14. Phase → module mapping

| Phase | Builds | Verifiable outcome |
|---|---|---|
| 0 | repo hygiene, `.gitignore`, README, `v0-legacy` tag, RUNBOOK skeleton, decisions doc | clean tree, reproducible baseline |
| 1 | `db/`, `domain/`, `lib/errors|logger`, `auth.service`, `users/sessions`, migrate + seed + `create-owner`, health | migrations run; owner can log in; 40+ unit/API tests green |
| 2 | Vite/Tailwind build, app shell, router, `api.js`, UI kit, `dashboard.service`, `/dashboard/summary` | dashboard numbers proven against SQL; login → dashboard on mobile + desktop |
| 3 | members repo/service/routes + Members UI + gate lookup + archive + duplicate detection | register/edit/search/archive with tests; duplicate mobile blocked |
| 4 | subscriptions + payments services/routes + Renewal UI + Payments UI + receipt share + balances | renew keeps both periods; part payment shows exact balance; receipt shares to WhatsApp |
| 5 | reports service/routes + Reports UI + exports | report totals reconcile with `payments` for any range; xlsx opens |
| 6 | legacy importer, migration rehearsal, hardening, deploy, UAT | owner runs a full day unaided; restore drill from offsite passes |

---

## 15. Explicit non-goals for v1

Payment gateway/UPI integration, attendance logging (deferred by owner), WhatsApp **automation** (share-sheet
only), SMS, biometric devices, member self-service portal, classes/trainers, payroll, accounting/GST filing,
multi-branch, multi-language UI, offline PWA.
