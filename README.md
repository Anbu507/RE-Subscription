# RE GYM — Membership Manager

> **"Everything that was previously maintained in a physical gym register should now be managed accurately,
> easily, and securely through this online application."**

A gym subscription management system for a single gym in India: members, plans, subscriptions, renewals, payments,
receipts, days-left tracking, and the reports an owner needs to run the place. Built to replace a paper register
without teaching him a new way of working.

**Status: Phase 0 complete · Phase 1 (backend foundation) in progress.**
Nothing is deployed yet, and the legacy prototype is preserved untouched in [`legacy/`](<legacy/>).

---

## What it does

| For the owner | For staff at the counter |
|---|---|
| Add/edit members, archive leavers, keep their history | Type a Member ID → instant green / orange / red card with days remaining |
| Configure plans and prices, record payments, hand out receipts | Register a new member and take payment in one screen |
| See today's collections, dues, expiring and expired memberships | Renew with two inputs (member + plan — dates are pre-filled) |
| Print/export day-book and monthly revenue reports | Share the receipt on WhatsApp |

Two roles, enforced on the server: **owner** (everything) and **staff** (register, renew, collect — no revenue
reports, no archiving, no voiding, no data export).

---

## Architecture at a glance

```
Browser ──HTTPS──► Caddy ──► Node/Express ──┬─► SQLite (WAL, persistent disk)
                            serves API      ├─► /var/backups → offsite (nightly, encrypted)
                            serves SPA      └─► audit_log (append-only)
```

| Layer | Choice | Why |
|---|---|---|
| Frontend | React 18 + Vite + Tailwind | preserves the existing UI investment; no runtime CDN |
| Backend | Node 24 + Express 5 | one process serves API and SPA (no CORS, one deploy) |
| Database | SQLite (WAL, FK on, `synchronous=FULL`) | single-gym workload; a backup is a file; full ACID |
| Validation | zod at every boundary | untrusted input never reaches SQL |
| Auth | server-side sessions, `HttpOnly` cookie, scrypt | revocable, not XSS-exfiltratable |
| Money | integer **paise** everywhere | exact ledger arithmetic |
| Dates | civil `YYYY-MM-DD` + app-computed `Asia/Kolkata` today | kills the legacy UTC/local bug class |

Dependencies at runtime: **`express` and `zod` only.** SQLite, password hashing, cookies, rate limiting and the test
runner come from Node itself — see [ADR-0009](<docs/adr/0009-minimal-dependency-posture.md>).

---

## Repository layout

```
.
├─ docs/          design + operations documentation (start at docs/README.md)
│  ├─ adr/        architecture decision records
│  ├─ schema.sql  validated DDL (28 assertions)
│  └─ RUNBOOK.md  backup / restore / disaster recovery
├─ legacy/        FROZEN original single-file app (tag v0-legacy) — do not edit
├─ server/        Express API, migrations, domain logic  (Phase 1+)
├─ web/           React + Vite SPA                       (Phase 2+)
└─ var/           runtime data: database, backups, uploads, logs (git-ignored)
```

---

## Design documentation

| Document | Contents |
|---|---|
| [docs/README.md](<docs/README.md>) | index and validation evidence |
| [PROJECT-ANALYSIS.md](<docs/PROJECT-ANALYSIS.md>) | what the legacy app does, its 18 defects, why |
| [ARCHITECTURE.md](<docs/ARCHITECTURE.md>) | stack, layout, auth, timezone, money, SQLite ops, backup, PostgreSQL path |
| [DATA-MODEL.md](<docs/DATA-MODEL.md>) | ER diagram, tables, derived rules, constraint matrix |
| [schema.sql](<docs/schema.sql>) | the DDL that migrations apply |
| [API.md](<docs/API.md>) | every endpoint, error catalogue, examples |
| [WORKFLOWS.md](<docs/WORKFLOWS.md>) | registration, gate, renewal, payments, archive, import, cutover |
| [DECISIONS-AND-QUESTIONS.md](<docs/DECISIONS-AND-QUESTIONS.md>) | locked decisions + open business questions |
| [RUNBOOK.md](<docs/RUNBOOK.md>) | backup, restore, disaster recovery, quarterly drill |
| [docs/adr/](<docs/adr/README.md>) | the "why" behind each irreversible choice |

---

## Business rules baked into the schema

| Rule | Where it is enforced |
|---|---|
| Plans: 1M ₹600 · 3M ₹1,500 · 6M ₹2,000 · 1Y ₹3,500 | `plans` seed rows (editable in Settings) |
| Admission fee ₹500, charged **once per member, ever** | `subscriptions.admission_fee_paise` + partial unique index |
| Expiry = start + calendar months, clamped to month end (31 Jan + 1M → 28/29 Feb) | `domain/dates.js` + tests |
| Renewal defaults to **today** if lapsed, else **expiry + 1 day** | `POST /members/:id/subscriptions` |
| A renewal is a new subscription row; old periods are never overwritten | triggers `trg_subscription_immutable`, `trg_subscription_no_delete` |
| Outstanding balance = total − payments; never stored | `v_subscription_money` + generated `total_paise` |
| Members are archived, never deleted | `trg_member_no_delete` |
| Every important change is audited | `audit_log` (append-only triggers) |
| "Today" is always `Asia/Kolkata`, computed in the app | banned `date('now')` in SQL; 3-timezone tests |

---

## Getting started

### Prerequisites

* **Node.js ≥ 24** (uses the built-in `node:sqlite`)
* `pnpm` (or `npm`) for the workspace
* Nothing else — no Docker, no database server

### Run the tests (the only command that matters right now)

```bash
node --test server/test/            # unit + API + schema + backup/restore
```

### Run the API locally (available after Phase 1)

```bash
cp .env.example .env                # then edit secrets
node server/scripts/create-owner.mjs --email you@example.com --name "Owner"
node server/scripts/migrate.mjs     # idempotent, version-tracked
node server/src/server.js           # http://localhost:3000/api/v1/health
```

### The legacy prototype

`legacy/index.html` is the original application, frozen at tag `v0-legacy`. It is **not** served, built or tested,
and it posts to a **live unauthenticated Apps Script endpoint** — do not open it in a browser that can reach the
gym's real data. See [`legacy/README.md`](<legacy/README.md>).

---

## Roadmap

| Phase | Scope | State |
|---|---|---|
| 0 | Repository safety, docs, ADRs, legacy tag, runbook | ✅ complete |
| 1 | Database, migrations, auth (owner + staff), member API, audit log | 🔄 in progress |
| 2 | App shell + dashboard on real data | pending |
| 3 | Member management UI, gate lookup | pending |
| 4 | Subscriptions, renewals, payments, receipts, balances | pending |
| 5 | Reports and exports | pending |
| 6 | Legacy migration, hardening, deploy, UAT | pending |

Deferred by the owner and not built: attendance check-in, automated WhatsApp reminders, payment gateway,
multi-branch.

---

## Conventions

* **Nothing is deleted.** Archive (members), cancel (subscriptions), void (payments).
* **Money is `_paise` integers.** Never floats, never strings.
* **Dates are civil `YYYY-MM-DD`.** Instants are UTC with `Z`.
* **Parameterised SQL only**, and only inside `server/src/repositories/`.
* **Authorisation is server-side.** A hidden button is not a permission.
* **Every behaviour gets a test** before the phase is called done.
* **No secrets, no production data, and no credentials in git.**

## Security notes

* The legacy Apps Script endpoint is never called without explicit written approval.
* `.env`, `var/`, database files and backups are git-ignored; secrets live in a password manager.
* Sessions are server-side and revocable; passwords are memory-hard hashed and never logged.
* Backups are encrypted before leaving the host — see [RUNBOOK.md](<docs/RUNBOOK.md>).
