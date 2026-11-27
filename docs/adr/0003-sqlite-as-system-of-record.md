# ADR-0003 — SQLite as the system of record, on persistent disk

**Status:** Accepted · **Date:** 2026-11-27

## Context

The workload is one gym, one counter, 2–5 staff, a few hundred members and a few hundred writes per day. The
alternative is a managed PostgreSQL instance costing money and operations attention for capacity that will never be
used. The legacy system's real problem was not the storage engine — it was that a spreadsheet cannot express
members → subscriptions → payments.

## Decision

SQLite, file-per-database, WAL journal, `synchronous=FULL`, `foreign_keys=ON`, `busy_timeout=5000`, one Node
process, one writer, on a **persistent volume** with nightly `.backup`/`VACUUM INTO` snapshots (see
[`../RUNBOOK.md`](<../RUNBOOK.md>)).

## Consequences

* Positive: zero-ops database; a backup is a file; local dev and production are the same engine.
* Positive: full ACID transactions for register-and-pay flows; constraints and triggers enforce integrity
  (ADR-0004, ADR-0008).
* Positive: tests run against a real database in a temp file — no mocks, no container.
* Negative: **no horizontal scaling.** Two processes writing one file is out of scope. The trigger for migrating is
  a second branch or sustained concurrency (documented path in `ARCHITECTURE.md` §11).
* Negative: backups are our responsibility — hence the runbook and the automated restore test in Phase 1.
* Explicitly forbidden: serverless hosts with ephemeral filesystems (data loss), and file-copy backups of a live
  database (torn copies). Use `VACUUM INTO` / `.backup`.
* PostgreSQL migration stays cheap because SQL lives only in `repositories/` and the schema avoids SQLite-only types.

## Alternatives rejected

* **Managed PostgreSQL** — correct at multi-branch scale, premature and costlier now.
* **Google Sheets (status quo)** — no constraints, no transactions, no relational integrity; source of all 18 legacy
  defects.
* **DuckDB / LiteFS / embedded KV** — worse write semantics or less relational integrity for a money ledger.
