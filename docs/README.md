# Design Documentation — RE GYM Membership Manager

Review these in order. Nothing here is implementation; Phase 0 starts only after your approval.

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

## Not yet done (deliberately)

* No `server/` or `web/` code — Phase 1 begins after approval.
* No call to the legacy Apps Script endpoint; the live Google Sheet is untouched.
* No dependency installed, no lockfile, no package.json.

## Current repository state (after Phase 0)

```
v0-legacy             —  annotated tag → 5953cdf, the frozen original (single-file prototype)
main                  —  Phase 0: docs, ADRs, runbook, .gitignore, README
├─ legacy/            —  index.html, byte-identical to v0-legacy:index.html (blob 51b649e)
├─ docs/              —  design set + adr/ + RUNBOOK.md + schema.sql + validate_schema.py
└─ README.md          —  project overview and setup
```
