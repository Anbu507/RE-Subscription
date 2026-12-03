# RE GYM — Membership Manager

> **"Everything that was previously maintained in a physical gym register should now be managed accurately,
> easily, and securely through this online application."**

A gym subscription management system for a single gym in India: members, plans, subscriptions, renewals, payments,
receipts, days-left tracking, and the reports an owner needs to run the place. Built to replace a paper register
without teaching him a new way of working.

**Status: Phase 0 ✅ · Phase 1 ✅ (backend) · Phase 2 ✅ (app + dashboard) · Phase 4 ✅ (subscriptions, renewals, payments, receipts) · Phase 5 ✅ (reports + exports) · next: Phase 6 (migration & go-live).**
The application runs the full gym day today: sign in, gate lookup, register, sell a membership, take payment,
share a receipt, renew, chase dues, and report on the money with Excel exports. The legacy prototype is preserved
untouched in [`legacy/`](<legacy/>).

---

## What it does (and what is built so far)

| Capability | State |
|---|---|
| Web app: sign-in, responsive admin shell, design system, loading/empty/error states | ✅ Phase 2 |
| Dashboard on live data: totals, inactive/archived, registrations by month, recent members | ✅ Phase 2 |
| Gate lookup with the original green / orange / red verdicts and days remaining | ✅ Phase 2 |
| Member register UI: search, filter, paginate, add, edit, profile, archive/restore | ✅ Phase 2 |
| Member API: create, search, edit, archive/restore, duplicate detection | ✅ Phase 1 |
| Secure owner + staff authentication, capability-based permissions | ✅ Phase 1 |
| Subscription plans & prices seeded (1M ₹600 · 3M ₹1,500 · 6M ₹2,000 · 1Y ₹3,500) | ✅ Phase 1 |
| ₹500 admission fee configured; once-per-member rule enforced by the database | ✅ Phase 1 |
| Append-only audit trail for every important change | ✅ Phase 1 |
| Subscriptions, renewals, part payments, dues, receipts with WhatsApp share | ✅ Phase 4 |
| Reports and exports (CSV for the accountant) | ✅ Phase 5 |

---

## Architecture at a glance

```
Browser ──HTTPS──► Caddy ──► Node/Express ──┬─► SQLite (WAL, persistent disk)
                            serves API      ├─► var/backups → offsite (nightly, verified)
                            serves SPA      └─► audit_log (append-only)
```

| Layer | Choice | Why |
|---|---|---|
| Frontend | React 18 + Vite + Tailwind | preserves the UI investment; no runtime CDN |
| Backend | Node 24 + Express 5 | one process serves API and SPA (no CORS, one deploy) |
| Database | SQLite via `node:sqlite` (WAL, FK on, `synchronous=FULL`) | single-gym workload; a backup is a file; full ACID |
| Validation | zod at every boundary | untrusted input never reaches SQL |
| Auth | server-side sessions, `HttpOnly` cookie, scrypt | revocable, not XSS-exfiltratable |
| Money | integer **paise** everywhere | exact ledger arithmetic |
| Dates | civil `YYYY-MM-DD` + app-computed `Asia/Kolkata` today | kills the legacy UTC/local bug class |

Dependencies at runtime: **`express` and `zod` only.** SQLite, password hashing, cookies, rate limiting, CSRF and
the test runner come from Node itself — see [ADR-0009](<docs/adr/0009-minimal-dependency-posture.md>).

---

## Repository layout

```
.
├─ docs/             design + operations documentation (start at docs/README.md)
│  ├─ adr/           architecture decision records
│  ├─ schema.sql     validated DDL (design artefact)
│  ├─ PHASE-1.md     what Phase 1 shipped, with tests and known limitations
│  ├─ PHASE-2.md     what Phase 2 shipped, with screenshots and test evidence
│  ├─ screenshots/   captures of every screen (desktop + phone)
│  └─ RUNBOOK.md     backup / restore / disaster recovery
├─ legacy/           FROZEN original single-file app (tag v0-legacy) — do not edit
├─ server/
│  ├─ src/
│  │  ├─ app.js          express app factory (testable, injectable clock) + static SPA
│  │  ├─ server.js       boot: config → db → migrate → seed → listen
│  │  ├─ config.js       env parsing + validation (fails fast)
│  │  ├─ capabilities.js role → capability matrix
│  │  ├─ db/             connection, PRAGMAs, migrations runner, seed, migrations/*.sql
│  │  ├─ domain/         pure date / money / status rules (no I/O)
│  │  ├─ repositories/   the only place SQL is written
│  │  ├─ services/       transactions, invariants, audit, dashboard aggregates
│  │  ├─ routes/         HTTP layer
│  │  ├─ middleware/     auth, CSRF, rate limit, security headers, error handling
│  │  └─ lib/            errors, logger, password, validation, backup
│  ├─ scripts/           migrate, create-owner, backup, test-tz, demo-data
│  └─ test/              113 tests (domain, schema, API, auth, audit, backup, dashboard)
├─ web/                  React + Vite + Tailwind SPA
│  ├─ src/components/    layout shell + reusable UI kit
│  ├─ src/features/      auth, dashboard, gate, members, phase placeholders
│  ├─ src/lib/           the single HTTP layer + formatters + navigation model
│  └─ e2e/               browser acceptance suite + screenshot capture
├─ var/                  runtime data: database, backups, uploads (git-ignored)
└─ package.json          scripts + the two runtime dependencies
```

---

## Getting started

### Prerequisites

* **Node.js ≥ 24** (uses the built-in `node:sqlite`)
* `pnpm` (`corepack enable` works too)
* Chrome or Edge, only for the browser test suite

### Install and set up

```bash
pnpm install
cp .env.example .env            # edit DATABASE_PATH / APP_ORIGIN / COOKIE_SECURE
pnpm migrate                    # creates var/data/regym.db, applies migrations, seeds plans + settings
pnpm create-owner -- --email you@example.com --name "Gym Owner"
pnpm build                      # builds the web app into web/dist
```

`pnpm create-owner` prompts for the password without echoing it (or reads it from stdin for automation). The
password is never passed as an argument, so it cannot leak into shell history or the process list.

### Run

```bash
pnpm start                      # http://localhost:3000 — app + API on one origin
pnpm dev:web                    # or: Vite dev server on :5173, proxying /api to :3000
```

The Express process serves `web/dist` when it exists, so production and local behave the same way: one origin,
first-party session cookies, no CORS configuration.

### Optional: demo / presentation data

```bash
pnpm demo -- --reset                # presentation instance: seeded demo DB, prints URL + password
node server/scripts/demo-data.mjs   # or just fill a development database (refuses in production)
```

`pnpm demo` uses its own database (`var/demo/regym-demo.db`), listens on all interfaces so a phone on the same
Wi-Fi can open it, and prints the laptop URL, the phone URL, the sign-in details and which member IDs demonstrate
each gate colour. See [docs/DEMO.md](<docs/DEMO.md>) for the walkthrough.

### Test

```bash
pnpm test                       # 150 backend tests: domain, schema, API, auth, audit, backup, dashboard, money, reports
pnpm test:tz                    # the same suite under Asia/Kolkata, UTC and America/New_York
node web/e2e/acceptance.mjs     # 24 browser checks in Chrome against a throwaway database
node web/e2e/screenshots.mjs    # regenerate docs/screenshots/*.png
```

### Back up

```bash
pnpm backup                     # var/backups/regym-<timestamp>.db, verified against the live DB
```

Every backup is checked (`PRAGMA integrity_check`, foreign keys, row counts, money total) and the script exits
non-zero if any check fails, so a monitor can alert. See [docs/RUNBOOK.md](<docs/RUNBOOK.md>).

### Trying the API by hand

```bash
curl -s localhost:3000/api/v1/health
curl -s -c jar -H 'Content-Type: application/json' -H 'X-Requested-With: XMLHttpRequest' \
     -d '{"email":"you@example.com","password":"..."}' localhost:3000/api/v1/auth/login
curl -s -b jar 'localhost:3000/api/v1/gate/lookup?q=7637'
```

Mutations require the `X-Requested-With: XMLHttpRequest` header (CSRF defence); a browser client sends it
automatically.

---

## Business rules baked into the schema

| Rule | Where it is enforced |
|---|---|
| Plans: 1M ₹600 · 3M ₹1,500 · 6M ₹2,000 · 1Y ₹3,500 | `plans` seed rows (editable in Settings) |
| Admission fee ₹500, charged **once per member, ever** | `subscriptions.admission_fee_paise` + partial unique index |
| Expiry = start + calendar months, clamped to month end (31 Jan + 1M → 28/29 Feb) | `domain/dates.js` + 14 date tests |
| Expiry date is the **inclusive** last valid day (27 Nov + 1M → valid through 27 Dec) | `endDateFor()` — matches the legacy app exactly |
| Renewal defaults to **today** if lapsed, else **expiry + 1 day** | `renewalStartDate()` |
| A renewal is a new subscription row; old periods are never overwritten | triggers `trg_subscription_immutable`, `trg_subscription_no_delete` |
| Outstanding balance = total − payments; never stored | `v_subscription_money` + generated `total_paise` |
| Members are archived, never deleted | `trg_member_no_delete` |
| Every important change is audited | `audit_log` (append-only triggers) |
| "Today" is always `Asia/Kolkata`, computed in the app | `date('now')` banned in SQL; 3-timezone test runs |

---

## Documentation

| Document | Contents |
|---|---|
| [docs/README.md](<docs/README.md>) | index, validation evidence |
| [PROJECT-ANALYSIS.md](<docs/PROJECT-ANALYSIS.md>) | the legacy app, its 18 defects, roadmap |
| [ARCHITECTURE.md](<docs/ARCHITECTURE.md>) | stack, layout, auth, timezone, money, SQLite ops, deployment |
| [DATA-MODEL.md](<docs/DATA-MODEL.md>) | ER diagram, tables, derived rules, constraint matrix |
| [API.md](<docs/API.md>) | endpoint catalogue, error codes, examples |
| [WORKFLOWS.md](<docs/WORKFLOWS.md>) | registration, gate, renewal, payments, archive, import, cutover |
| [PHASE-1.md](<docs/PHASE-1.md>) | what Phase 1 shipped, test evidence, known limitations |
| [PHASE-2.md](<docs/PHASE-2.md>) | what Phase 2 shipped, screenshots, browser test evidence |
| [PHASE-4.md](<docs/PHASE-4.md>) | what Phase 4 shipped: subscriptions, money, receipts, test evidence |
| [docs/screenshots/](<docs/screenshots/01-login.png>) | every screen, desktop and phone |
| [DEMO.md](<docs/DEMO.md>) | how to present the app: setup, 6-minute script, likely questions, fallbacks |
| [DEPLOYMENT.md](<docs/DEPLOYMENT.md>) | hosting comparison, the free platform chosen, env vars, deploy/backup/reset, limits |
| [RUNBOOK.md](<docs/RUNBOOK.md>) | backup, restore, disaster recovery, quarterly drill |
| [docs/adr/](<docs/adr/README.md>) | the "why" behind each irreversible choice |

---

## Roadmap

| Phase | Scope | State |
|---|---|---|
| 0 | Repository safety, docs, ADRs, legacy tag, runbook | ✅ complete |
| 1 | Database, migrations, auth (owner + staff), member API, audit log | ✅ complete |
| 2 | App shell, dashboard on real data, gate lookup, member management UI | ✅ complete |
| 3 | Member-management refinement (the UI shipped inside Phase 2) | ✅ folded into Phase 2 |
| 4 | Subscriptions, renewals, payments, receipts, balances | ✅ complete |
| 5 | Reports and exports | ✅ complete |
| 6 | Legacy migration, hardening, deploy, UAT | next |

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
* Sessions are server-side and revocable; passwords are scrypt-hashed and never logged.
* Backups are encrypted before leaving the host — see [RUNBOOK.md](<docs/RUNBOOK.md>).
