# Design Documentation — RE GYM Membership Manager

Design first, then implementation. Each phase has its own report; the design documents describe the target the
code is held to.

| Document | What it answers |
|---|---|
| [`PROJECT-ANALYSIS.md`](<PROJECT-ANALYSIS.md>) | What the original app does, its 18 defects, why they exist, and the roadmap that fixes them |
| [`ARCHITECTURE.md`](<ARCHITECTURE.md>) | Stack, repository layout, request lifecycle, auth/session, timezone, money, SQLite in production, backup/restore, deployment, PostgreSQL migration path, all trade-offs |
| [`DATA-MODEL.md`](<DATA-MODEL.md>) | ER diagram, table reference, derived-value rules, constraint enforcement matrix, indexes, design decisions |
| [`schema.sql`](<schema.sql>) | The actual DDL — tables, checks, triggers, views, seed prices. Runs on SQLite 3.53 |
| [`validate_schema.py`](<validate_schema.py>) | Harness proving the schema's guarantees: 28 assertions (11 functional + 17 constraint), all passing |
| [`API.md`](<API.md>) | Every endpoint, request/response shapes, error catalogue, rate limits, worked examples |
| [`WORKFLOWS.md`](<WORKFLOWS.md>) | Flow + sequence diagrams: registration, gate lookup, renewal, payments/receipts, void, archive, import, cutover, state machines, edge cases |
| [`DECISIONS-AND-QUESTIONS.md`](<DECISIONS-AND-QUESTIONS.md>) | What your answers locked in, what I assumed, and the 14 questions that need the gym master |
| [`PHASE-1.md`](<PHASE-1.md>) | What Phase 1 shipped: database structure, endpoints, auth, test evidence, deviations, known limitations |
| [`PHASE-2.md`](<PHASE-2.md>) | What Phase 2 shipped: screens, API integration, browser tests, screenshots, known limitations |
| [`PHASE-4.md`](<PHASE-4.md>) | What Phase 4 shipped: subscriptions, renewals, payments, receipts, test evidence |
| [`PHASE-5.md`](<PHASE-5.md>) | What Phase 5 shipped: reports, ageing, CSV exports, test evidence |
| [`DEMO.md`](<DEMO.md>) | How to present the app: setup, script, likely questions, fallbacks |
| [`DEPLOYMENT.md`](<DEPLOYMENT.md>) | Hosting comparison, the chosen free platform, env vars, deploy/backup/reset/rollback, limits |
| [`screenshots/`](<screenshots/01-login.png>) | Every screen captured from the running app (desktop + phone) |
| [`adr/`](<adr/README.md>) | Why each irreversible choice was made (9 records) |

## Verified so far

```
$ python docs/validate_schema.py docs/schema.sql
== sqlite version: 3.53.1
PASS  total_paise is generated (600 + 500 admission = 110000)
PASS  balance is zero after full payment
PASS  cancel is an allowed subscription update
PASS  void is an allowed payment update
PASS  voided payment no longer counts toward paid
PASS  v_member_current resolves the latest subscription
PASS  plans carry the owner's prices
PASS  admission fee setting is 500 rupees
PASS  foreign_keys pragma is on for this connection
PASS  payment retry with the same client_ref is blocked
PASS  payments without client_ref are still allowed (legacy/import)
RESULT: ALL CHECKS PASSED
```

The eleven printed checks come with seventeen further negated assertions (immutability triggers, deletion bans,
duplicate codes, second admission fee, inverted dates, over-discount, malformed mobile, zero payment, unknown
method, retry-safe payment, append-only audit) that must raise — they all do.

## Implementation status

* Phase 0: repository safety, docs, ADRs, runbook — complete and committed.
* Phase 1: database, migrations, auth, member API, audit log — complete; see [`PHASE-1.md`](<PHASE-1.md>).
* Phase 2: React app, dashboard, gate lookup, member register — complete; see [`PHASE-2.md`](<PHASE-2.md>).
* No call to the legacy Apps Script endpoint; the live Google Sheet is untouched.

## Current repository state (after Phase 2)

```
v0-legacy             —  annotated tag → 5953cdf, the frozen original (single-file prototype)
main
├─ legacy/            —  index.html, byte-identical to v0-legacy:index.html (blob 51b649e)
├─ docs/              —  design set + adr/ + schema.sql + RUNBOOK.md + PHASE-1/2 + screenshots/
├─ server/            —  Express API: db/, domain/, repositories/, services/, routes/, middleware/, test/
├─ web/               —  React + Vite + Tailwind SPA, browser acceptance suite
├─ var/               —  runtime data, git-ignored (database, backups)
└─ README.md          —  project overview, setup, roadmap
```

Runtime dependencies: `express`, `zod` (server) and `react`, `react-dom`, `react-router-dom` (web).
Everything else — SQLite, hashing, cookies, the HTTP security layer, the test runner and the icons — is built in.
