# RE GYM — Membership Manager

## Stage 1 (Repository Analysis) & Stage 2 (Product Planning + Roadmap)

Status: **awaiting owner/manager review — no application code changed yet.**
Baseline: `main` @ `5953cdf` (initial commit, 2026-11-27 07:28 IST), 1 tracked file.

---

## 1. Executive summary

The repository is a **single 1,095-line `index.html`** containing the whole product: React 18 loaded from a
CDN, JSX compiled in the browser by Babel Standalone, Tailwind from a CDN, SheetJS for Excel, and a
Google Sheets backend reached through a hard-coded Apps Script URL.

It is a genuinely useful prototype that encodes the gym owner's real workflow well — **Member ID as the
handle, a reception gate search that shows green/orange/red, and a one-screen renewal**. Those three ideas
are the product's soul and should survive the rebuild.

What it is **not** yet: there is no server code in the repo (the backend is a Google Sheet the owner controls
elsewhere), no database, no authentication, no money, and no history integrity. The gap between the current
state and "replaces the physical register" is mostly **payments, history, and trust in the data** — not
visual polish.

Recommended direction: **keep React + the dark/lime identity + the owner's vocabulary, replace the
Sheet-as-database with a real relational API (Node + SQLite), and build the money layer the register
actually needs.**

---

## 2. What exists today

### 2.1 Inventory

| Item | State |
|---|---|
| Tracked files | `index.html` only |
| Commits | 1 (`Initial commit: RE-GYM Membership Manager`) |
| Branches | `main` only |
| Build system | none — browser-side Babel, no bundling, no minification |
| Dependencies | React 18 UMD, ReactDOM 18 UMD, `@babel/standalone`, `cdn.tailwindcss.com`, `xlsx-0.20.1` — all remote |
| Server code in repo | none |
| Database | Google Sheet + `localStorage` cache |
| Auth | none |
| Tests | none |
| Docs | none (no README) |
| Lint/format config | none |

### 2.2 Runtime architecture (as built)

```
Browser (React 18, JSX via Babel standalone, Tailwind CDN)
   |
   |  GET  <Apps Script URL>            -> { status:"success", members:[[...]], renewals:[[...]] }
   |  POST <Apps Script URL> (no-cors)  -> { action:"sync_all", members:[...], renewals:[...] }
   v
Google Apps Script  ->  Google Sheet (two tabs / two ranges)
   ^
   |  mirror
localStorage  regym_members / regym_renewals
```

The response is **positional**, not keyed: `members` rows are read as
`[memberId, name, plan, renewalDate, validDate, mobile]` (`index.html:161-177`) and `renewals` rows as
`[id, memberId, memberName, plan, startDate, expiryDate, timestamp]` (`index.html:180-189`). `members.slice(1)`
assumes row 0 is a header. Any column reorder or an owner-inserted column silently corrupts the mapping.

### 2.3 De-facto schema

```
member   { memberId (string, user-typed, acts as PK), name, mobile,
           plan: "1M"|"3M"|"6M"|"1Y", renewalDate (= start of current period),
           validDate (= expiry), createdAt }
renewal  { id: "REN-<epoch ms>", memberId, memberName, plan,
           startDate, expiryDate, timestamp (UTC ISO) }
```

No money fields anywhere. No status field — status is derived at render time from `validDate` vs today
(`index.html:74-82`): `EXPIRED` (< 0 days), `EXPIRING_SOON` (≤ 7 days), else `ACTIVE`.

### 2.4 The owner's workflow, as encoded

1. **Register** a member with a handwritten Member ID (e.g. `7637`), name, mobile, plan, start date.
   Expiry is computed as start + calendar months, clamped to month end (`index.html:54-65`).
2. **At the counter**, type the ID/name/mobile into the gate box; the member's card turns green, orange, or
   red with "N days remaining" (`index.html:580-645`). This is the digital equivalent of a register lookup.
3. **Renew** by ID: pick a new plan, start date defaults to *today* if expired or *expiry + 1 day* if still
   active (`index.html:311`), expiry recomputed, and a renewal row is appended.
4. **Fix mistakes** with an Edit modal, or delete a member outright.
5. **Bulk-load** a paper/Excel list through Excel import; **back up** by exporting Excel.
6. Watch six counters: total, active, expiring soon, expired, today's new, today's renewals.

Two implied conventions worth preserving: the **Member ID is spoken out loud at the counter**, and
**"renewal date" means the start of the paid period**, not the expiry. The new UI must not rename these
concepts out from under a non-technical owner.

---

## 3. Feature assessment against the brief

Legend: **Present** = works · **Partial** = exists but unsafe/incomplete · **Missing** = absent.

### A. Member management

| Requirement | State | Notes |
|---|---|---|
| Add member | Present | ID + name required, mobile optional |
| Edit / update | Partial | Edits can silently rewrite expiry (see D-05); no edit of ID; no `updatedAt` |
| Full profile | Partial | "History" modal shows renewals only (`index.html:1049-1070`) — no contact, join date, payments |
| Search & filter | Present | Client-side substring on ID/name/mobile; 4 status filters |
| Membership history | Partial | Renewal rows exist but are mutable-by-omission: edits don't update them, deletes orphan them |
| Activate / deactivate / archive | Missing | Only hard `Delete` (`index.html:344-350`); archived members vanish from all reports |
| Avoid duplicates | Partial | Case-insensitive ID check on add (`index.html:273`); **no** mobile/name duplicate detection; imports merge by ID only |

### B. Subscription management

| Requirement | State | Notes |
|---|---|---|
| Configurable plans | Partial | Four plans hard-coded in 4+ places (`index.html:32-33`, two `<select>`s, import whitelist) — no price, no editing |
| Monthly / quarterly / half / yearly | Present | `1M/3M/6M/1Y` |
| Assign subscription | Present | Implicit: a member row *is* the subscription |
| Track start / end | Present | `renewalDate` / `validDate` |
| Active / expired / expiring views | Present | Derived, not stored |
| Renewals | Partial | Works, but creates a parallel record alongside the mutable member row (dual source of truth) |
| Subscription history | Partial | Append-only list of renewals; no link to the period it replaced, no cancellation, no refund |
| Custom durations | Missing | Enum only; no days-based or arbitrary periods |

### C. Payment management

| Requirement | State |
|---|---|
| Record payments | Missing |
| Paid / pending / partial | Missing |
| Payment history | Missing |
| Outstanding balances | Missing |
| Methods (cash / UPI / bank) | Missing |
| Receipts | Missing |
| Financial accuracy | Missing — **no monetary field exists in the codebase** |

This is the single largest gap. The app today answers "is he allowed in?" but not "how much did he pay, how
much does he owe, and what did we collect this month?" — which is the part the paper register really holds.

### D. Dashboard

| KPI required | State |
|---|---|
| Total / active / expired / expiring | Present |
| Today's new registrations | Present but wrong for imports (imported rows get `createdAt = today`, inflating it) |
| Today's renewals | Present but **UTC-vs-IST bug** (D-04) |
| Today's collections | Missing |
| Pending payments | Missing |
| Monthly revenue | Missing |

### E. Renewal & expiry tracking

| Requirement | State |
|---|---|
| Identify approaching expiry | Present (7-day window, hard-coded) |
| Highlight expired | Present |
| Simple, quick renewal | Present — genuinely good: 2 inputs |
| Keep previous subscription records | Partial (history rows exist; deletions and edits break the chain) |
| No history lost on renew | Partial — see D-03, D-05 |

### F. Reports & records

All missing except "export the member list to `.xlsx`" (`index.html:432-446`). No date-ranged reports, no
collection/revenue/pending reports, no renewal report, no print-friendly output.

### G. Not in the brief but implied by the UI

The dashboard is titled **"Instant Reception Gate Check-In"**, but nothing is recorded — there is no
attendance log, so "who came in today" cannot be answered. Either rename it honestly or record check-ins
(recommended later phase, see §9).

---

## 4. Defect log

Severity: **S1** data loss / wrong money · **S2** wrong data · **S3** UX/robustness · **S4** code health.

| ID | Sev | Finding | Evidence | Impact |
|---|---|---|---|---|
| D-01 | S1 | `POST` uses `mode: "no-cors"`, so the response is opaque; a rejected write is indistinguishable from success and `syncState` is set to `live` regardless | `index.html:212-225` | Owner believes data is saved in the cloud when it is not |
| D-02 | S1 | On load, a silent `pullFromGoogleSheet(true)` replaces `members`/`renewals` state with server data | `index.html:228-230`, `191-194` | Any write that failed under D-01 is **silently erased on next refresh** |
| D-03 | S1 | `handleDeleteMember` drops the member but keeps their renewal rows, then pushes both | `index.html:344-350` | Orphaned history; "today's renewals" keeps counting a deleted person |
| D-04 | S2 | `todayRenewals` compares a **UTC** `toISOString()` timestamp against a **local** date prefix | `index.html:248` | Renewals between 00:00–05:30 IST are counted on the previous day |
| D-05 | S2 | Editing a member recomputes `validDate = renewalDate + plan` and overwrites the row, without touching the matching renewal record | `index.html:353-366` | A typo fix silently changes expiry; history and current state drift apart |
| D-06 | S2 | `parseFlexibleDate` returns **today** for anything it cannot parse | `index.html:84-111` | A malformed Excel cell becomes a full new membership starting today; no warning |
| D-07 | S2 | Excel import ignores any expiry column and recomputes it from plan | `index.html:390-399` | Export → re-import round trip shifts expiries for any extended/custom period |
| D-08 | S2 | CSV/XLSX header matching uses substring `includes()` on all headers | `index.html:383-386` | Ambiguous headers can bind to the wrong column silently |
| D-09 | S3 | Import applies immediately with no preview, dry-run, or rollback | `index.html:418-422` | One bad file rewrites live data and pushes it to the Sheet |
| D-10 | S3 | No authentication; the deployed app and the Apps Script URL are open to anyone with the link | whole app | All member names and mobile numbers are exposed |
| D-11 | S3 | Destructive delete sits next to Edit, confirmed only by `window.confirm` | `index.html:764-783` | Mis-tap in a hurry permanently removes a member |
| D-12 | S3 | `user-scalable=no, maximum-scale=1.0` | `index.html:5` | Blocks pinch-zoom (accessibility) |
| D-13 | S3 | No loading skeletons, no error boundary, no empty/error states beyond one line of text; toast disappears in 3.5 s | `index.html:149-152` | Silent-feeling failures; owner cannot tell "loading" from "broken" |
| D-14 | S3 | API URL hard-coded in the client | `index.html:30` | Rotating the deployment requires editing and redeploying the page |
| D-15 | S4 | 1,095-line single file: data layer, business rules, and every screen in one scope | `index.html` | Untestable, unmergeable, risky to change |
| D-16 | S4 | Dates are local-time strings with no timezone contract; money has no type | everywhere | Ambiguous semantics for reporting |
| D-17 | S4 | Plan enum duplicated in ≥4 places | `index.html:32-33`, `831-842`, `898-905`, `397` | Adding a plan means editing four spots consistently |
| D-18 | S4 | `readAsBinaryString` (deprecated) for XLSX | `index.html:427` | Fragile encoding path; blocks typed adoption |

Non-defects worth keeping: calendar-month expiry with month-end clamping, `expiry + 1 day` default on
active renewals, case-insensitive ID matching, offline `localStorage` fallback, and the green/orange/red
gate card. These are real domain insight.

---

## 5. Root causes (not symptoms)

1. **The Sheet is the schema.** A spreadsheet cannot express "one member, many subscriptions, many payments"
   without denormalising into exactly the flat row we have. Every S1/S2 defect above is a consequence.
2. **Two sources of truth for the same period.** The member row carries the current period *and* the renewal
   list carries it again. Nothing keeps them in sync, so nothing can be trusted.
3. **Writes are optimistic and unverifiable.** Local-first state + fire-and-forget sync + blind reload = the
   classic silent-overwrite pattern.
4. **No money model**, so the register is only half-digitised.
5. **No separation of concerns**, so no unit of behaviour can be tested.

---

## 6. Proposed product

### 6.1 Scope discipline

Single gym. One owner account, optional staff accounts. No tenancy, no payment gateway, no payroll, no
class booking, no biometric integration. If a feature does not help replace a line in the paper register,
it waits.

### 6.2 Information architecture

Six destinations, replacing five:

| # | Destination | Purpose | Preserves |
|---|---|---|---|
| 1 | **Dashboard** | today's money + attention list | KPI grid |
| 2 | **Gate / Check-in** | type ID → green/orange/red card | the "Instant Reception" box |
| 3 | **Members** | directory, profile, add/edit/archive | directory + add form |
| 4 | **Renewals** | expiring queue + one-screen renew | renewal flow |
| 5 | **Payments** | record, receipt, outstanding | *new — the register's money column* |
| 6 | **Reports** | daily collection, monthly revenue, active/expired/pending, export | *new* |
| — | **Settings** | plans & prices, gym details, users | *new (replaces hard-coded enums)* |

Add and Edit become **modals/panels**, not destinations — registration gets faster and the nav stays short.
Mobile keeps 5 tabs max (Settings moves into the header menu).

### 6.3 Proposed data model (SQLite dialect)

```sql
-- who can use the app
users(id, email UNIQUE, password_hash, name, role CHECK(role IN ('owner','staff')),
      active, created_at, last_login_at)

-- the member, and only the member's own facts
members(id, member_code UNIQUE,             -- "7637"
        name, mobile, alt_mobile, gender, dob, address, photo_path,
        join_date,                          -- never overwritten
        status CHECK(status IN ('active','inactive','archived')),
        notes, created_at, updated_at, archived_at)

-- what is sold
plans(id, code, name, duration_months, duration_days, price,
      active, sort_order)                   -- seeded 1M/3M/6M/1Y from Settings

-- one row per purchased period => history is structural, not a side list
subscriptions(id, member_id FK, plan_id FK NULL,
              plan_name, duration_months, duration_days,   -- snapshot: plans change
              start_date, end_date,
              price, discount, total_amount,               -- money owed for this period
              amount_recorded BOOLEAN,                     -- false for migrated legacy rows
              status CHECK(status IN ('active','expired','cancelled')),
              source CHECK(source IN ('new','renewal','import','manual')),
              previous_subscription_id FK NULL,            -- renewal chain
              created_at, created_by, notes)

-- money actually received
payments(id, member_id FK, subscription_id FK NULL,
         amount, method CHECK(method IN ('cash','upi','card','bank','other')),
         paid_on, reference, receipt_no UNIQUE, notes,
         created_at, created_by, voided_at)
-- balance(subscription) = total_amount - SUM(payments.amount) where voided_at IS NULL
-- status is derived: paid / partial / pending — never stored, never drifts

attendance(id, member_id FK, subscription_id FK, checked_in_at)   -- later phase
settings(key PRIMARY KEY, value)                                    -- gym name, currency, grace days, receipt prefix
audit_log(id, user_id, action, entity, entity_id, before_json, after_json, created_at)
```

Invariants to enforce in the API *and* the DB:

* at most one `status='active'` subscription per member (partial unique index);
* `end_date >= start_date`; `payments.amount > 0`; a payment cannot exceed `total_amount` for its subscription;
* `member_code` immutable after creation (renames break the counter's spoken handle);
* deleting is never allowed — only `archived` (and archived rows stay visible to reports with a flag);
* subscriptions/payments are append-or-void, never edited into a different amount.

### 6.4 Business rules (canonical)

1. `end_date = start_date + plan duration` using calendar months with month-end clamping, then `+ days` for
   custom durations; expiry day is **inclusive** — a member valid "until 27 Nov" is allowed in on 27 Nov.
2. Status is always computed from `end_date` vs today in **Asia/Kolkata**: `EXPIRED` if `end_date < today`,
   `EXPIRING` if `0 <= end_date - today <= expiring_window` (default 7, configurable), else `ACTIVE`.
3. Renewing an active member starts the new period at `old_end + 1 day`; renewing an expired or new member
   starts at the chosen start date (default today). Backdating and overlapping are rejected unless the owner
   explicitly confirms a "gap/overlap override", which is written to the audit log.
4. A renewal **creates a new subscription row** and links `previous_subscription_id`. The old row keeps its
   own dates, price, and payments forever.
5. Every payment belongs to a member; it should also name a subscription, and *must* if the member has more
   than one unpaid period. Unallocated payment = explicit `subscription_id NULL` (advance/pre-payment).
6. Money owed comes from subscriptions, money received from payments; the app never stores a "balance" column.
7. Legacy/migrated subscriptions carry `amount_recorded = false` and are excluded from revenue but counted in
   "unrecorded amounts" so the books never claim fictional income.
8. Any destructive or money-affecting change writes an `audit_log` row.
9. Archiving hides a member from the gate and the active list, never from any report dated before the archive.

### 6.5 Technical options

| | A. Node + Express + SQLite (recommended) | B. Supabase/Postgres |
|---|---|---|
| Preserves stack | React stays; only the browser-Babel dev hack is dropped | React stays; adds a vendor + SDK |
| Hosting | one small host with a persistent disk (Render/Railway/Fly/VPS) | managed, zero ops |
| Cost | ~free tier to a few $/month | free tier, then paid |
| Data ownership | owner's file, trivially backed up nightly (`sqlite3 .backup`) | in a vendor project |
| Fit for single-gym, low concurrency | excellent | more than needed |
| Auth | implemented explicitly (sessions) | built-in, but vendor-shaped |
| Extra dependencies | express, better-sqlite3, argon2/bcrypt, cookie-session | supabase-js, RLS policies in SQL |

Both are defensible. A is recommended because it keeps everything in one repo the owner can back up and
because the workload (one counter, a few hundred members) is squarely SQLite territory. B only wins if the
owner wants no server to manage at all — in that case plan for the vendor lock-in.

**Deliberate trade-offs:**

* Drop browser-side Babel (`@babel/standalone`) → Vite build. Same React, same JSX; the page goes from
  ~1.4 MB of CDN scripts + in-browser transpile to a prebuilt bundle. *This is a stack-preserving change,
  not a framework swap.*
* Replace `cdn.tailwindcss.com` with a built Tailwind pipeline (same utility classes, no runtime JIT).
* Keep SheetJS for import/export (it is already the owner's mental model for "backup to Excel").
* No Redux/Zustand/React-Query unless a real need appears; a small typed fetch layer + `useState` is enough.

---

## 7. Migration of live data

The owner's Sheet is production data. Cutover plan:

1. **Freeze + export.** Owner exports both tabs to `.xlsx` (or we call the existing Apps Script GET one last
   time with his permission). Record the export timestamp; it is the cutover boundary.
2. **Dry-run importer** (CLI, idempotent): reads the export, normalises dates/plans/mobiles, reports
   duplicates (same mobile, different IDs), unparseable rows, and members with no renewal history. Output is
   a report + a staging DB, not the live DB.
3. **Load** members, then one `source='import'` subscription per member from `renewalDate`/`validDate`, with
   `amount_recorded = false` (we do not invent payments).
4. **Verify** counts: Sheet rows = imported members; sum of active flags; spot-check 10 members against the
   register by hand.
5. **Parallel week** (optional, recommended): owner uses the new app read-only for lookups at the counter while
   still writing to the register; discrepancies are logged and fixed.
6. **Cutover**, then keep the Sheet read-only as an archival snapshot.

---

## 8. Roadmap

Estimates are working-day ranges for one agent + owner review, and are sequencing guidance, not promises.
Each phase ends with a demonstrable, verifiable result and stops for review.

### Phase 0 — Safety net (0.5 day)
`.gitignore`, README, docs, `main` protected by a working branch per phase, tag the current state
(`v0-legacy`), and a decision record for the stack choice.
**Done when:** the current prototype is reproducible from a tag and the repo has a documented structure.
*No functional change to the app.*

### Phase 1 — Data foundation (2–3 days)
SQLite schema + migrations + seed plans/settings; API: members CRUD-with-archive, plans, settings; duplicate
detection by mobile/name; auth (owner login, session cookie, argon2), audit log scaffolding.
**Done when:** a scripted API test suite covers create/duplicate/archive + date/status rules, and a curl
walkthrough can register, edit, and archive a member.

### Phase 2 — App shell + Dashboard on real data (2–3 days)
Vite + React + Tailwind build, design tokens (keep dark zinc/lime), routing, layout, table/card primitives,
toast/empty/loading/error states. Dashboard KPIs computed by SQL, not by client loops.
**Done when:** dashboard numbers come from the DB and match hand-written SQL; all 10 KPIs exist
(including today's collections, pending, month revenue).

### Phase 3 — Members (3–4 days)
Directory with server-side search/filter/sort/pagination, add (fast path: ID auto-suggest, mobile validation,
duplicate warning), edit, full profile (subscriptions + payments + join date + notes), archive/restore.
**Done when:** registering a member twice with the same mobile is caught, archived members appear in history
reports but not in the gate, and 500 seeded members paginate in <1 s.

### Phase 4 — Subscriptions, renewals, payments (4–5 days)
Plans with prices; assign subscription on registration; renewal queue (expiring/expired) and the one-screen
renew; new-subscription-chain history; record payment (partial/multiple methods), outstanding balances,
payment history, receipt view + print/PDF, void/reversal with reason.
**Done when:** renewing a member keeps both periods and both payments intact; a part payment shows
`partial` and the exact balance; a receipt prints with gym name, member, period, amount, method, date.

### Phase 5 — Reports (2–3 days)
Daily collection, monthly revenue (per plan/method), active members, expired, renewals, pending payments —
all date-ranged, all exportable to `.xlsx`/CSV, plus a print stylesheet.
**Done when:** report totals reconcile with the payments table for any date range, and exports open cleanly.

### Phase 6 — Migration, hardening, deploy (2–3 days)
Dry-run importer + real migration (§7), rate-limited login, security headers, input validation everywhere,
backup job + restore drill, error monitoring, owner UAT script and fixes.
**Done when:** the owner completes a scripted day of operations (register → gate → renew → collect → report)
with no developer help, and a restored backup is byte-identical in row counts.

### Backlog — not scheduled, no phase number
Only after the register replacement is live and the owner asks for it: attendance check-in log, automated
WhatsApp/SMS expiry reminders, photo capture, multi-staff permission refinement, offline PWA mode.

**Total to a usable production system: ~15–20 working days**, with Phases 3–4 carrying most of the risk.

---

## 9. Testing plan (Stage 5, applied per phase)

* **Unit (vitest):** `end_date` math incl. 31 Jan + 1M, leap-year 29 Feb, custom `months + days`; status
  boundaries at `end_date == today`, `== today+7`, `== today+8`; balance = total − paid; receipt numbering.
* **API (supertest + in-memory SQLite):** duplicate member code/mobile, renew chain integrity, payment
  overpayment rejection, archive visibility in reports, concurrent renewal (no double active subscription).
* **Permission:** staff cannot delete/archive/void or open revenue reports.
* **Migration:** importer run twice = no duplicates; malformed rows reported, not silently dated today.
* **Timezone:** assertions run with `TZ=Asia/Kolkata` and again with a UTC host to prove D-04 is dead.
* **Manual/UX checklist:** 360 px, 768 px, 1440 px; keyboard-only registration; Lighthouse ≥ 90 on
  performance/accessibility for the dashboard; every button does something or is absent.
* **Data-volume:** seed 2,000 members / 6,000 subscriptions and check gate lookup and directory latency.

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Owner's real workflows differ from what the code suggests | 30-minute workflow interview + UAT script per phase, before Phase 3 |
| Legacy Sheet has dirty data (dup mobiles, free-text dates, renamed plans) | dry-run importer report, owner-confirmed resolution list |
| Money semantics unclear (advance/part payments, discounts, joining fee) | settle in settings + explicit "override" that is audited |
| Hosting/cost decisions stall delivery | decide in Phase 1; default to one small managed host with a disk |
| Scope creep (attendance, SMS, trainers) | parked in the backlog until the register replacement is live |

## 11. Non-goals for v1

Payment gateway, class/batch scheduling, trainer payroll, diet plans, biometric hardware, mobile apps,
multi-branch, accounting/GST filing, customer-facing portal.

---

## 12. Decisions needed before Phase 1

1. **Backend** — A (Node + SQLite, recommended) or B (Supabase/Postgres)?
2. **Plan prices** — amounts for 1M / 3M / 6M / 1Y (and any joining/admission fee), currency ₹?
3. **Payment reality** — does he take part payments / advances / discounts, or is it always full-and-upfront?
4. **Staff accounts** — owner only, or owner + 1–2 reception staff with restricted rights?
5. **Existing data** — can we get a full export of both Sheet tabs (or read the current Apps Script once)?
6. **Hosting** — does he already own a domain/server, or should this go on a cheap managed host I configure?
7. **Receipts** — printed/PDF, or just on-screen + WhatsApp share?
8. **Language** — English-only UI, or English + Tamil labels for counter staff?
9. **Gate check-in** — keep it as lookup-only for now, or start recording attendance (deferred, see backlog)?

---

## 13. What will be preserved, explicitly

* The dark zinc + lime identity and mobile-first layout.
* **Member ID as the spoken handle** and the instant gate lookup with green/orange/red verdicts.
* The two-field renewal screen and the "expiry + 1 day / today" default.
* Calendar-month expiry with month-end clamping (the owner's real rule).
* Excel in/out as the owner's own backup path.
* The owner's vocabulary: Member, Member ID, Plan, Renewal Date, Expiry/Valid Date.
* Offline tolerance — reads must not white-screen when the network blips.
