# Data Model & Database Schema — v1

Companion artifacts: [`schema.sql`](<schema.sql>) (executable DDL, validated), [`validate_schema.py`](<validate_schema.py>)
(the validation harness that proves the constraints fire).

**Validation status:** the DDL runs clean on SQLite 3.53; **28 assertions pass** (11 functional checks + 17
constraint assertions) — generated totals, balance view, immutability triggers, deletion bans, duplicate/admission
guards, invert-date and over-discount rejects, malformed input rejects, void behaviour, retry-safe payments,
append-only audit, seed prices.

---

## 1. The one idea that fixes the original

The legacy app stores *current state on the member row* and keeps a **parallel** renewals list. Two sources of
truth for the same period ⇒ drift, lost history, silent overwrites.

v1 reverses it:

> **A member owns facts about a person. A subscription owns a paid period. A payment owns money received.
> Nothing is derived-and-stored; nothing is ever mutated into a different fact.**

Consequences that fall out automatically:

* Renewal = **INSERT** a subscription that links to its predecessor. Old periods can't be damaged because
  nothing updates them.
* Outstanding balance = `total_paise − SUM(payments)` and can never disagree with itself.
* "Expired" is a computation of `end_date` vs today, not a flag that some job must remember to flip.
* Archiving flips one column on the member; every historical row stays exactly where it was.

---

## 2. ER diagram

```mermaid
erDiagram
    USERS ||--o{ SESSIONS      : "opens"
    USERS ||--o{ AUDIT_LOG     : "authors"
    USERS ||--o{ MEMBERS       : "created_by"
    USERS ||--o{ SUBSCRIPTIONS : "created_by"
    USERS ||--o{ PAYMENTS      : "created_by"
    MEMBERS ||--o{ SUBSCRIPTIONS : "holds"
    MEMBERS ||--o{ PAYMENTS    : "pays"
    PLANS   ||--o{ SUBSCRIPTIONS : "catalogue source"
    SUBSCRIPTIONS ||--o{ PAYMENTS : "settled by"
    SUBSCRIPTIONS ||--o| SUBSCRIPTIONS : "renewed_from"

    MEMBERS {
        INTEGER id PK
        TEXT member_code UK "immutable, spoken handle"
        TEXT name
        TEXT mobile "10 digits, WhatsApp receipt target"
        TEXT join_date "business day, immutable"
        TEXT status "active | archived"
        TEXT archive_reason
        TEXT archived_at
    }
    PLANS {
        INTEGER id PK
        TEXT code UK "1M | 3M | 6M | 1Y"
        INTEGER duration_months
        INTEGER duration_days "custom periods"
        INTEGER price_paise
        INTEGER is_active
    }
    SUBSCRIPTIONS {
        INTEGER id PK
        INTEGER member_id FK
        INTEGER plan_id FK "nullable = custom period"
        TEXT plan_code "snapshot"
        TEXT plan_name "snapshot"
        TEXT start_date
        TEXT end_date "inclusive"
        INTEGER price_paise
        INTEGER discount_paise
        INTEGER admission_fee_paise "first subscription only"
        INTEGER total_paise "GENERATED"
        TEXT source "new | renewal | import | manual"
        INTEGER previous_subscription_id FK "renewal chain"
        TEXT cancelled_at
    }
    PAYMENTS {
        INTEGER id PK
        TEXT receipt_no UK
        INTEGER member_id FK
        INTEGER subscription_id FK "nullable = unallocated"
        INTEGER amount_paise
        TEXT method "cash | upi | card | bank | other"
        TEXT paid_on "business day"
        TEXT voided_at "void replaces delete"
    }
    USERS {
        INTEGER id PK
        TEXT email UK
        TEXT password_hash "argon2id"
        TEXT role "owner | staff"
    }
    SESSIONS {
        TEXT id PK "sha256(token)"
        INTEGER user_id FK
        TEXT expires_at
        TEXT revoked_at
    }
    AUDIT_LOG {
        INTEGER id PK
        TEXT at
        INTEGER user_id FK
        TEXT actor_label "snapshot"
        TEXT action
        TEXT entity
        TEXT entity_id
        TEXT before_json
        TEXT after_json
    }
```

ASCII fallback (for reviewers without a Mermaid renderer):

```
                    ┌──────────────┐
        ┌───────────│    PLANS     │  catalogue only: code, months+days, price
        │           └──────┬───────┘
        │ (plan_id, nullable)        1
        │           ┌──────▼──────────────────────────────────────────┐
        │      ┌────│             SUBSCRIPTIONS                     │────┐
        │      │    │  one row = one paid period (never mutated)    │    │
        │      │    │  start_date ── end_date (inclusive)           │    │
        │      │    │  price − discount + admission = total_paise   │    │
        │      │    │  previous_subscription_id ──┐ (renewal chain) │    │
        │      │    └──────────────▲──────────────┼────────────────┘    │
        │      │ 1                 │              └─────────────────────┘
        │      │                   │ 0..*
        │      │              ┌────┴──────────┐
   ┌────▼──────┴──┐           │   PAYMENTS    │  money actually received
   │   MEMBERS    │ 1     0..*│ receipt_no UK │  void, never delete
   │ member_code  │◄──────────│ amount_paise  │
   │ status       │  holds    │ method, paid_on│
   │ join_date    │           └───────────────┘
   └──────┬───────┘
          │ created_by/archived by
   ┌──────▼───────┐     ┌──────────┐     ┌────────────┐
   │    USERS     │────▶│ SESSIONS │     │  AUDIT_LOG │◄── every important write
   │ owner|staff  │     └──────────┘     │ append-only│
   └──────────────┘                      └────────────┘
```

---

## 3. Relationships and cardinality

| Relationship | Cardinality | FK | On delete | Why |
|---|---|---|---|---|
| member → subscriptions | 1 : 0..* | `subscriptions.member_id` | RESTRICT | History outlives activity; no cascade |
| member → payments | 1 : 0..* | `payments.member_id` | RESTRICT | Money is never orphaned |
| plan → subscriptions | 1 : 0..* | `subscriptions.plan_id` (nullable) | RESTRICT | Plans are retired, not deleted; NULL = ad-hoc period |
| subscription → payments | 1 : 0..* | `payments.subscription_id` (nullable) | RESTRICT | NULL = unallocated amount |
| subscription → subscription | 1 : 0..1 | `previous_subscription_id` | RESTRICT | Renewal chain, self-referencing |
| user → sessions | 1 : 0..* | `sessions.user_id` | CASCADE | Dead sessions are worthless |
| user → audit_log | 1 : 0..* | `audit_log.user_id` | SET NULL | Trail survives staff removal; `actor_label` keeps the name |
| user → members/subscriptions/payments | 1 : 0..* | `created_by` | SET NULL | Attribution, not ownership |

There is **no** table for renewals: a renewal *is* a subscription with `source='renewal'` and a
`previous_subscription_id`. This is the single most important simplification over the legacy design.

Attendance is intentionally **absent** (owner: "not now"). Extension point documented in §10.

---

## 4. Table reference

### 4.1 `members`

The person only. Holds **no** plan, expiry, or money facts — those live in subscriptions and payments.

| Column | Type | Rule |
|---|---|---|
| `member_code` | TEXT UNIQUE COLLATE NOCASE | The spoken handle (`7637`). **Immutable** (trigger). Case-insensitive uniqueness prevents `7637`/`A7637` collisions |
| `name` | TEXT | Required, trimmed |
| `mobile` | TEXT NULL | 10 digits or NULL. Required for new members via API (WhatsApp receipt target); legacy rows may be NULL |
| `alt_mobile`, `gender`, `dob`, `address`, `photo_path` | optional | Profile extras, none load-bearing |
| `join_date` | TEXT `YYYY-MM-DD` | Immutable (trigger). The real "member since" — the legacy app lost this on first renewal |
| `status` | `active` / `archived` | Archive = soft delete. `archived_at` and `archive_reason` are coupled by CHECK |
| `created_at` / `updated_at` | UTC instant | |

Deleting is impossible (trigger `trg_member_no_delete`). "Deactivate" and "archive" are the same operation in
v1 — one hidden-from-gate state, with a reason — because two near-identical states would confuse the owner.

### 4.2 `plans`

Configurable by the owner; seeded with his real prices.

| code | name | months | price |
|---|---|---|---|
| `1M` | 1 Month | 1 | ₹600 |
| `3M` | 3 Months | 3 | ₹1,500 |
| `6M` | 6 Months | 6 | ₹2,000 |
| `1Y` | 1 Year | 12 | ₹3,500 |

`duration_months` **and** `duration_days` exist so custom periods (e.g. "1 month + 10 days", "45 days") are
first-class, not a hack. Plans are never deleted: `is_active = 0` retires them, and because each subscription
snapshots `plan_code`, `plan_name`, duration and price, **repricing tomorrow never rewrites yesterday's
books**. The codes `1M/3M/6M/1Y` are deliberately preserved so the owner's existing Excel files and his own
vocabulary keep working.

### 4.3 `subscriptions`

One row per purchased period; append-only.

* `total_paise` is a **generated column**: `price_paise − discount_paise + admission_fee_paise`. It cannot be
  set directly, so it can never disagree with its parts.
* `admission_fee_paise` is the ₹500 one-time charge, carried by the member's **first** subscription. Enforced
  by a partial unique index (`uq_sub_admission_once`) — a second admission fee for the same member is rejected
  by the database, not just by the UI.
* `cancelled_at`/`cancel_reason` are the only mutable columns (besides `notes`); everything financial and
  temporal is frozen by `trg_subscription_immutable`.
* `previous_subscription_id` chains renewals. It is the audit-visible proof that "this renewal followed that
  period".
* `source` distinguishes `new` (registration), `renewal`, `import` (migrated legacy), `manual` (owner
  correcting a record).

### 4.4 `payments`

Money received; **void**, never delete, never edit.

* `amount_paise > 0` — a negative "refund" is a new, explicit feature later; it is not a payment today.
* `paid_on` is the **business day in Asia/Kolkata**, separate from `created_at` (a UTC instant). This is what
  daily-collection reports group by; getting this wrong is exactly the legacy timezone bug (D-04).
* `receipt_no` is unique and gapless per year (`RE-2026-0001`), allocated inside the same transaction as the
  insert.
* `voided_at` + `void_reason` remove a wrong entry from all balances **without deleting the evidence**.
* `client_ref` is an optional UUID supplied by the UI per submission; a partial unique index
  (`uq_pay_client_ref`) makes a retried request — flaky mobile network, double tap — return the original
  payment instead of minting a second receipt. Legacy/imported rows leave it NULL.

### 4.5 `users` / `sessions`

Accounts: `owner` and `staff` (owner said both will use it). Passwords are argon2id. Sessions are server-side;
the cookie holds a random token, the table stores only its SHA-256, so a database leak cannot be replayed.
`failed_attempts`/`locked_until` implement lockout.

### 4.6 `audit_log`

Append-only (two triggers). Records `member.create`, `member.update`, `member.archive`, `member.restore`,
`subscription.create`, `subscription.cancel`, `payment.create`, `payment.void`, `plan.create`, `plan.update`,
`plan.deactivate`, `settings.update`, `user.create`, `user.deactivate`, `auth.login_failed`.

`actor_label` is a snapshot string (`"owner: saravanan@…"`), so the trail still reads correctly after staff
accounts are removed. `before_json`/`after_json` store the changed fields only, never passwords or tokens.

### 4.7 `settings` / `sequences`

Key/value settings (JSON-encoded values) so gym name, address, phone, admission fee, expiring window and grace
days are owner-editable without deployment. `sequences` provides gapless receipt numbering
(`receipt:2026` → `RE-2026-0001`), updated in the payment transaction.

### 4.8 Views

* `v_subscription_money` — per subscription: `total_paise`, `paid_paise`, `balance_paise`, and a derived
  `settlement` (`paid` / `partial` / `unpaid` / `cancelled`). Voided payments are excluded.
* `v_member_current` — the member plus their **latest non-cancelled subscription** (by `end_date`, then `id`).
  This is the single source for the gate card and the directory row.

Neither view stores status; status needs "today", which is passed from the app (§5).

---

## 5. Derived values — the exact rules

### 5.1 Period end (the owner's real rule, preserved from the original)

```
end_date(start, months, days):
    d = start
    if months > 0:    d = (d.year, d.month + months, min(d.day, days_in_target_month))
    if days > 0:      d = d + days          # civil-date arithmetic, no timezone
    return d            # INCLUSIVE last valid day
```

> **Correction (Phase 1, found during implementation):** an earlier revision of this section added the custom
> days *before* the months, and its worked examples were one day short of the legacy behaviour. The implemented
> rule — months first with month-end clamping, then days, and the end date being the inclusive last valid day —
> is exactly what the legacy `addCalendarMonths` produced, and it is locked by tests in
> `server/test/dates.test.js`. The owner's members keep the expiry dates they already have.

Examples that must pass as tests:

| start | plan | end_date |
|---|---|---|
| 2026-01-31 | 1M | 2026-02-28 |
| 2028-01-31 | 1M | 2028-02-29 (leap) |
| 2026-11-27 | 1M | 2026-12-27 |
| 2026-11-27 | 3M | 2027-02-27 |
| 2026-11-27 | 1Y | 2027-11-27 |
| 2026-11-27 | 0M + 45d | 2027-01-11 |
| 2026-11-27 | 1M + 10d | 2027-01-06 |

Note the semantics: a member starting 27 Nov on a 1-month plan is valid **through 27 Dec**, and the gate shows
"valid until 27-Dec-2026". This matches the legacy `addCalendarMonths` and therefore the owner's mental model.

### 5.2 Effective status (computed, never stored)

Inputs: latest non-cancelled subscription, `today` (Asia/Kolkata), `expiring_window_days` (default 7),
`grace_days` (default 0).

```
days_remaining = calendar_days_between(today, end_date)     # positive => still valid

if no subscription                 -> NO_PLAN   (red,    "No active plan")
elif subscription.cancelled_at     -> CANCELLED (red,    "Cancelled")
elif days_remaining < 0            -> EXPIRED   (red,    "Expired N days ago")
elif days_remaining <= window      -> EXPIRING  (orange, "N days left")
else                               -> ACTIVE    (green,  "N days left")

allowed_in_gate = status in (ACTIVE, EXPIRING)
                  or (status == EXPIRED and -days_remaining <= grace_days)
```

The three colours the owner already uses are preserved exactly; `NO_PLAN` and `CANCELLED` reuse red with a
distinct label rather than inventing a fourth colour. The API renders these as the lowercase strings
`active | expiring | expired | no_plan | cancelled` (see `API.md` §5).

### 5.3 Money

```
subscription.total_paise = price_paise − discount_paise + admission_fee_paise   (generated)
subscription.paid_paise  = SUM(payments.amount_paise WHERE voided_at IS NULL)
subscription.balance_paise = total_paise − paid_paise
member.outstanding_paise = SUM(balance_paise) over non-cancelled subscriptions
member.advance_paise     = SUM(amount_paise) of payments with subscription_id IS NULL
```

`settlement` (paid / partial / unpaid) is derived from those numbers — there is no column that can drift.

**Money unit:** every amount is an INTEGER in **paise** (₹600 = `60000`). No floats anywhere, no rounding
ambiguity, no `0.1 + 0.2` class of bug. The UI formats; the API transports integers.

### 5.4 Overlap and renewal-start rules

* A member may not hold two non-cancelled subscriptions whose periods intersect. Not expressible as a SQLite
  constraint, so the service checks inside the write transaction:
  `EXISTS(subscription WHERE member_id=? AND start_date <= new_end AND end_date >= new_start)`.
* Renewal default start (the owner's rule, preserved): **today** if expired/cancelled/no plan, else
  **previous end_date + 1 day**.
* Backdated starts and gaps are allowed when the owner explicitly confirms (`override: true`), and are written
  to the audit log with the previous subscription's dates for comparison.
* Advance payment is modelled as an **early renewal**: the future-dated subscription is created first, then the
  payment. This removes the need for a credit-ledger/allocations table entirely (§9).

---

## 6. Constraint enforcement matrix

Four layers; each row states where the rule is guaranteed.

| Rule | DB | Service | API | UI |
|---|---|---|---|---|
| `member_code` unique, case-insensitive | UNIQUE ✓ | duplicate check ✓ | 409 `MEMBER_CODE_TAKEN` | inline error |
| `member_code` / `join_date` immutable | trigger ✓ | — | PATCH rejects fields | field disabled |
| Members never deleted | trigger ✓ | — | no DELETE route | "Archive" only |
| Subscription period/financials immutable | trigger ✓ | — | no PUT route | edit disabled |
| One admission fee per member | partial UNIQUE ✓ | ✓ | 409 `ADMISSION_ALREADY_CHARGED` | fee hidden after first |
| `end_date >= start_date` | CHECK ✓ | validation ✓ | 422 | date picker min |
| `discount <= price` | CHECK ✓ | validation ✓ | 422 | max = price |
| Subscriptions never deleted | trigger ✓ | — | cancel route only | "Cancel" |
| Payments never deleted | trigger ✓ | — | void route only | "Void" |
| Payment amount > 0, known method | CHECK ✓ | validation ✓ | 422 | input types |
| A retried payment cannot create a 2nd receipt | partial UNIQUE `client_ref` ✓ | lookup-and-return ✓ | 200 replay | disabled submit |
| Payment ≤ remaining balance | — | ✓ (transactional SUM) | 422 `PAYMENT_EXCEEDS_BALANCE` | max = balance |
| No overlapping periods | — | ✓ (transactional) | 409 `PERIOD_OVERLAP` | warning + confirm |
| Audit rows append-only | trigger ✓ | — | no route | — |
| Session expiry | — | ✓ | 401 | redirect to login |
| Role permissions | — | ✓ | 403 | hidden controls |

Anything enforced only in the UI is treated as not enforced — the service layer is the boundary that matters,
which is what lets the same rules be covered by API tests.

---

## 7. Receipt numbering

* Sequence per calendar year: `receipt:2026` with `prefix='RE-2026-'`, `width=4`.
* Allocation happens inside the payment transaction; SQLite serialises writers, so no gaps and no duplicates
  under concurrent staff use.
* Format: `RE-2026-0001`. Next year starts a new `receipt:2027` sequence automatically.
* Voided receipts keep their number (a voided receipt is still a real document in the register).

---

## 8. Indexes and the queries they serve

| Index | Query |
|---|---|
| `members.member_code` (unique) | gate lookup by exact ID — the hottest path |
| `idx_members_mobile`, `idx_members_name` | gate/directory search by phone, name |
| `idx_members_status` | directory filter, archived exclusion |
| `idx_sub_member_end`, `idx_sub_member` | member profile history, current-period resolution |
| `idx_sub_end` | expiring queue, expired report, "who needs a call today" |
| `idx_pay_member`, `idx_pay_paid_on` | member payment history, daily collection |
| `idx_pay_sub` | balance calculation per subscription |
| `idx_audit_entity`, `idx_audit_at` | "what happened to member 7637", audit review |

Search strategy: `LIKE '%q%'` on `member_code`/`name`/`mobile` is fine to roughly 5,000 members (single-digit
milliseconds). Beyond that, switch to FTS5 — noted, not built, because building it now would be premature.

---

## 9. Design decisions worth arguing about

| Decision | Choice | Alternative rejected, and why |
|---|---|---|
| Renewal storage | separate `subscriptions` row + `previous_subscription_id` | a `renewals` table duplicating period data (the legacy approach) — two sources of truth |
| Effective status | computed per request from dates | stored `status` column + nightly job — drifts, and the drift is invisible until it costs money |
| Balance | computed from payments | stored `balance` column — the classic source of "the books don't add up" |
| Admission fee | column on the first subscription | separate `charges`/`invoices` table — right for a billing system, overkill for one ₹500 one-time fee |
| Advances | early renewal (future-dated subscription) | `payment_allocations` credit ledger — correct but heavy; a gym advance is always "for the next period" |
| Money type | INTEGER paise | REAL rupees — float rounding in a ledger is unacceptable |
| Payment idempotency | `payments.client_ref` partial unique index | a generic `idempotency_keys` table — one column covers the only workflow where a double-submit costs money; duplicate members are already blocked by `member_code` uniqueness and duplicate renewal periods by the overlap rule |
| Member deletion | archive only | soft-delete flag + hidden rows scattered in every query — archive is the same thing, named honestly |
| `total_paise` | generated column | computed in JS — two implementations drift; the DB should be the single calculator |

---

## 10. Extension points (deliberately not built)

* **Attendance** (owner deferred): add `attendance(id, member_id, subscription_id, checked_in_at)` — no change
  to existing tables. The gate screen is already the natural place to write it.
* **Refunds**: add `payments.amount_paise` allowing negative + `refund_of_payment_id`; the void model already
  covers the common case ("entry was wrong").
* **WhatsApp automation**: a `notifications` outbox table + provider adapter; today's receipt is a share link,
  which needs no table.
* **Multi-branch**: add `branch_id` to members/subscriptions/payments/users; every report gains a filter.
  Out of scope until there is a second gym.
* **PostgreSQL**: see `ARCHITECTURE.md` §11 — the schema is written to port (no SQLite-only types, no
  `date('now')`, dates as TEXT/`DATE`, minor-unit integers).
