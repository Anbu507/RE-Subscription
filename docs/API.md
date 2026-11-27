# REST API Specification — v1

Base URL: `https://<host>/api/v1` · JSON only (`application/json; charset=utf-8`) · UTF-8
Server-side design rules live in [`ARCHITECTURE.md`](<ARCHITECTURE.md>); shapes of rows come from
[`DATA-MODEL.md`](<DATA-MODEL.md>).

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Auth | `regym_sid` session cookie (`HttpOnly; Secure; SameSite=Lax`). Set by `POST /auth/login`, cleared by `POST /auth/logout` |
| CSRF | every non-GET requires header `X-Requested-With: XMLHttpRequest`; `Origin` must equal `APP_ORIGIN` |
| Business dates | `YYYY-MM-DD` (Asia/Kolkata civil date). The server decides "today"; clients may pass an explicit date only on report/queue endpoints |
| Instants | ISO-8601 UTC with `Z` |
| Money | integer **paise** in every request/response (`60000` = ₹600). No strings, no floats, no currency symbols |
| Booleans | real JSON booleans |
| `null` vs absent | `null` clears an optional field; absence leaves it unchanged on PATCH |
| Pagination | `?page=1&pageSize=25` → `meta:{page,pageSize,total,totalPages}`; `pageSize` max 100, default 25 |
| Sorting | `?sort=field` / `?sort=-field`; whitelisted per endpoint (unknown field → 422) |
| Filtering | explicit named params; unknown params ignored, unknown *values* → 422 |
| Idempotency | `POST /payments` accepts `client_ref` (UUID v4). Replaying the same `client_ref` returns the original payment with `200` + `Idempotent-Replay: true` instead of creating a duplicate |
| Errors | `{ error: { code, message, fields?, details?, requestId } }`; `message` is written for a gym owner, not a developer |
| Status codes | `200` read/update, `201` created, `204` no content, `400` malformed, `401` no session, `403` role/CSRF, `404` unknown id, `409` business conflict, `422` validation, `429` rate limited, `500` unexpected |
| Versioning | path `/v1`; breaking changes → `/v2`. Additive fields are not breaking |
| Files | `xlsx` endpoints return `Content-Disposition: attachment`; import uses `multipart/form-data` |

---

## 2. Endpoint index

Legend: 🔓 public · 👤 any authenticated · 🛡 owner only

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/health` | 🔓 | liveness + db + migration version |
| POST | `/auth/login` | 🔓 | start session |
| POST | `/auth/logout` | 👤 | revoke session |
| GET | `/auth/me` | 👤 | current user + permission flags |
| POST | `/auth/password` | 👤 | change own password |
| GET | `/auth/sessions` | 👤 | own active sessions |
| DELETE | `/auth/sessions/:id` | 👤 | revoke a session |
| GET | `/users` | 🛡 | staff accounts |
| POST | `/users` | 🛡 | create staff/owner account |
| PATCH | `/users/:id` | 🛡 | rename, change role, deactivate |
| POST | `/users/:id/password` | 🛡 | reset a password |
| GET | `/gate/lookup` | 👤 | **the counter lookup** (ID / name / mobile) |
| GET | `/members` | 👤 | directory: search, filter, paginate |
| POST | `/members` | 👤 | register (optionally with first subscription + payment) |
| GET | `/members/next-code` | 👤 | suggested next member code |
| GET | `/members/check-code` | 👤 | is this code free? |
| GET | `/members/:id` | 👤 | full profile (subscriptions + payments + summary) |
| PATCH | `/members/:id` | 👤 | edit profile fields |
| POST | `/members/:id/archive` | 🛡 | archive with reason |
| POST | `/members/:id/restore` | 🛡 | un-archive |
| GET | `/members/:id/subscriptions` | 👤 | subscription history |
| GET | `/members/:id/payments` | 👤 | payment history |
| GET | `/members/:id/renewal-defaults` | 👤 | powers the two-input renewal screen |
| POST | `/members/:id/subscriptions` | 👤 | **assign / renew** (subscription + payment in one transaction) |
| GET | `/subscriptions` | 👤 | period list (filter by dates/status) |
| GET | `/subscriptions/:id` | 👤 | period detail + money |
| POST | `/subscriptions/:id/cancel` | 🛡 | cancel a period (money stays) |
| GET | `/renewals/queue` | 👤 | expiring + expired queues |
| POST | `/payments` | 👤 | record payment → receipt |
| GET | `/payments` | 👤 | payment list (date/method/member filters) |
| GET | `/payments/:id` | 👤 | payment detail |
| GET | `/payments/:id/receipt` | 👤 | receipt JSON or WhatsApp text |
| POST | `/payments/:id/void` | 🛡 | void with reason |
| GET | `/plans` | 👤 | plan catalogue |
| POST | `/plans` | 🛡 | create plan |
| PATCH | `/plans/:id` | 🛡 | rename / reprice / retire |
| GET | `/dashboard/summary` | 👤 | KPIs + attention lists |
| GET | `/reports/daily-collection` | 👤 | day-book |
| GET | `/reports/monthly-revenue` | 🛡 | revenue by month |
| GET | `/reports/active-members` | 👤 | active list as of date |
| GET | `/reports/expired-members` | 👤 | expired list as of date |
| GET | `/reports/renewals` | 👤 | renewal log |
| GET | `/reports/pending-payments` | 👤 | dues |
| GET | `/reports/admissions` | 🛡 | admission-fee income |
| GET | `/settings` | 👤 | gym/locale/billing settings |
| PATCH | `/settings` | 🛡 | update settings |
| POST | `/import/xlsx` | 🛡 | Excel import (dry-run or commit) |
| GET | `/export/members.xlsx` | 🛡 | filtered member export |
| GET | `/audit` | 🛡 | audit trail |

**Deliberately absent:** `DELETE /members`, `DELETE /payments`, `PUT /subscriptions`. They cannot exist —
the database refuses (see DATA-MODEL §6).

---

## 3. Error catalogue

| Code | HTTP | When | Client behaviour |
|---|---|---|---|
| `VALIDATION_FAILED` | 422 | zod rejected a body/query | highlight `fields` |
| `IMMUTABLE_FIELD` | 422 | tried to patch `member_code`, `join_date`, plan `code`, or a subscription/payment financial field | disable the field; show "this record can't be changed" |
| `UNAUTHENTICATED` | 401 | no/expired session | redirect to login, keep return path |
| `FORBIDDEN` | 403 | role lacks capability | hide the control (should have been hidden) |
| `CSRF_FAILED` | 403 | missing header / bad origin | reload page |
| `NOT_FOUND` | 404 | unknown id | "record no longer exists" |
| `MEMBER_CODE_TAKEN` | 409 | code exists (case-insensitive) | focus code field |
| `DUPLICATE_MOBILE_WARNING` | 409 | same mobile exists, `strict=false` not set | show "possible duplicate" with link |
| `PERIOD_OVERLAP` | 409 | period intersects an existing non-cancelled one | show conflicting dates + override option (owner) |
| `ADMISSION_ALREADY_CHARGED` | 409 | member already has an admission fee | hide the fee |
| `PAYMENT_EXCEEDS_BALANCE` | 422 | amount > remaining | show `details.remaining_paise` |
| `INVALID_AMOUNT` | 422 | ≤ 0, non-integer, or > ₹10,00,000 | reject input |
| `SUBSCRIPTION_CANCELLED` | 409 | paying/renewing a cancelled period | refresh |
| `MEMBER_ARCHIVED` | 409 | renewing/paying a member who is archived | offer restore (owner) |
| `PLAN_RETIRED` | 409 | using `is_active=0` plan for a new sale | pick another |
| `PLAN_CODE_TAKEN` | 409 | duplicate plan code | — |
| `IMPORT_INVALID_FILE` | 422 | not xlsx/too large/too many rows | show limit |
| `RATE_LIMITED` | 429 | see §8 | backoff + message |
| `IDEMPOTENCY_CONFLICT` | 409 | same `client_ref`, different amount/content | regenerate ref |
| `INTERNAL` | 500 | unexpected | show `requestId`, suggest retry |

---

## 4. Auth

### POST `/auth/login`
```json
{ "email": "owner@regym.local", "password": "…" }
```
`200` + `Set-Cookie: regym_sid=…; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=28800`
```json
{ "data": { "user": { "id": 1, "name": "Saravanan", "role": "owner" }, "expires_at": "2026-11-28T05:41:00.000Z" } }
```
`401 INVALID_CREDENTIALS` (same message for unknown email and bad password), `423 ACCOUNT_LOCKED` after 5
failures with `details.retry_after_seconds`.

### GET `/auth/me`
```json
{ "data": { "user": { "id": 1, "name": "Saravanan", "email": "…", "role": "owner" },
            "capabilities": { "members.write": true, "members.archive": true, "payments.void": true,
                              "reports.revenue": true, "import": true, "settings.write": true } } }
```
The UI renders buttons from `capabilities`, so a hidden action is never a broken action.

### POST `/auth/password`
`{ "current_password": "…", "new_password": "…" }` → `204`, all other sessions revoked.

---

## 5. Gate lookup — the counter screen

### GET `/gate/lookup?q=7637&limit=6`
`q` matches member code exactly (case-insensitive), then name/mobile substring. Returns archived members too,
flagged, so staff understand "he is archived, not missing".

```json
{ "data": [ {
    "member": { "id": 41, "member_code": "7637", "name": "Seralathan A", "mobile": "9876543210",
                "status": "active", "joined_on": "2026-11-27" },
    "subscription": { "id": 118, "plan_code": "1M", "plan_name": "1 Month",
                      "start_date": "2026-11-27", "end_date": "2026-12-27",
                      "settlement": "paid", "total_paise": 110000, "paid_paise": 110000, "balance_paise": 0 },
    "status": "active",
    "days_remaining": 29,
    "allowed_in": true,
    "outstanding_paise": 0,
    "flags": { "archived": false, "has_dues": false, "admission_paid": true }
} ] }
```

`status` ∈ `active | expiring | expired | cancelled | no_plan` — exactly the three colours the owner knows
(green / orange / red), with `no_plan` and `cancelled` shown red but labelled distinctly.
`days_remaining` is a calendar-day difference (negative when expired).

---

## 6. Members

### GET `/members`
Query: `q`, `status=active|archived|all` (default `active`), `expiry=active|expiring|expired|none`,
`plan_code`, `dues=true`, `sort=code|name|joined|expiry|-expiry`, `page`, `pageSize`.

Each row is a compact member view (same `member`/`subscription`/`status`/`days_remaining`/`outstanding_paise`
shape as the gate), plus `archived_at`. One request fills the whole directory — no N+1.

### POST `/members` — register (atomic)
```json
{
  "member_code": "7637",
  "name": "Seralathan A",
  "mobile": "9876543210",
  "join_date": "2026-11-27",
  "gender": "male",
  "dob": null,
  "address": null,
  "notes": null,
  "subscription": {
    "plan_id": 1,
    "start_date": "2026-11-27",
    "discount_paise": 0,
    "admission_fee_paise": 50000,
    "payment": { "amount_paise": 110000, "method": "upi", "client_ref": "9f2c…" }
  }
}
```
* `subscription` is optional — a member without a plan is legal (`no_plan`, red card).
* `member_code` is trimmed and compared case-insensitively; `409 MEMBER_CODE_TAKEN` otherwise.
* Same-mobile detection returns `meta.warnings:[{code:"DUPLICATE_MOBILE", member_ids:[…], names:[…]}]` with `201`
  unless the client sends `strict_duplicate_check: true`, which upgrades it to `409`.
* `admission_fee_paise` defaults to the configured ₹500; sending it twice for one member → `409`.
* Everything (member + subscription + payment + receipt + audit) commits in **one transaction**.

`201`:
```json
{ "data": {
    "member": { "id": 41, "member_code": "7637", "name": "Seralathan A", "join_date": "2026-11-27" },
    "subscription": { "id": 118, "start_date": "2026-11-27", "end_date": "2026-12-27",
                      "total_paise": 110000, "settlement": "paid", "balance_paise": 0 },
    "payment": { "id": 901, "receipt_no": "RE-2026-0001", "amount_paise": 110000, "method": "upi" },
    "receipt": { "text": "…", "wa_me_url": "https://wa.me/9198XXXXXXXX?text=…" }
} }
```

### GET `/members/:id`
```json
{ "data": {
    "member": { …full row… },
    "current": { …gate-shaped current subscription or null… },
    "summary": { "outstanding_paise": 0, "advance_paise": 0, "lifetime_paid_paise": 110000,
                 "subscription_count": 1, "first_joined": "2026-11-27", "admission_paid": true },
    "subscriptions": [ { "id": 118, "plan_code": "1M", "plan_name": "1 Month",
                         "start_date": "…", "end_date": "…", "total_paise": 110000,
                         "paid_paise": 110000, "balance_paise": 0, "settlement": "paid",
                         "source": "new", "previous_subscription_id": null,
                         "status": "expired", "cancelled_at": null } ],
    "payments": [ { "id": 901, "receipt_no": "RE-2026-0001", "amount_paise": 110000,
                    "method": "upi", "paid_on": "2026-11-27", "voided_at": null,
                    "subscription_id": 118 } ]
} }
```

### PATCH `/members/:id`
Allowed: `name, mobile, alt_mobile, gender, dob, address, notes` — nothing financial, nothing identifying.
`member_code` and `join_date` are rejected with `422 IMMUTABLE_FIELD` (the DB would refuse anyway).

### POST `/members/:id/archive` · `/restore`  🛡
`{ "reason": "left the city" }` → `200 { data: { member, archived: true } }`.
Archiving blocks new subscriptions/payments for that member (`409 MEMBER_ARCHIVED`) but leaves every existing
row — and every report — untouched.

### GET `/members/next-code`
`{ "data": { "suggested": "7638", "is_free": true } }` — highest numeric code + 1, never a gap-filler.

### GET `/members/check-code?code=7637`
`{ "data": { "code": "7637", "available": false, "existing": { "id": 41, "name": "…" } } }`

---

## 7. Subscriptions, renewals, payments

### GET `/members/:id/renewal-defaults`
Powers the two-input renewal screen (ID → plan).
```json
{ "data": {
    "suggested_start_date": "2026-12-28",
    "date_rule": "day_after_expiry",          // or "today_when_expired"
    "current_end_date": "2026-12-27",
    "suggested_plan_id": 1,
    "admission_already_charged": true,
    "outstanding_paise": 0,
    "member_status": "active",
    "archived": false
} }
```

### POST `/members/:id/subscriptions` — assign or renew (atomic)
```json
{
  "plan_id": 2,                       // OR "custom": { … } — exactly one
  "custom": null,
  "start_date": "2026-12-27",         // optional; omitted → server applies the date rule
  "discount_paise": 0,
  "admission_fee_paise": 0,           // only valid if the member has none yet
  "notes": null,
  "override": { "allow_overlap": false, "reason": null },
  "payment": { "amount_paise": 150000, "method": "cash", "client_ref": "b71c…" }
}
```
Custom period (no plan):
```json
"custom": { "label": "1 Month + 10 Days", "price_paise": 70000,
            "duration_months": 1, "duration_days": 10 }
```
or absolute: `"custom": { "label": "Holiday pack", "price_paise": 100000, "end_date": "2027-01-15" }`.

Server behaviour (inside one transaction):
1. lock member; reject archived/cancelled cases;
2. resolve plan (or custom) → snapshot `plan_code/plan_name/duration/price`;
3. compute `end_date` with calendar clamping; derive duration when `end_date` was given;
4. if `start_date` omitted → `today` when expired/cancelled/no plan, else `previous end + 1 day`;
5. overlap check → `409 PERIOD_OVERLAP` unless `override.allow_overlap` and role is owner (audited);
6. `admission_fee_paise` only if the member has none;
7. insert subscription with `previous_subscription_id` = member's latest;
8. if `payment` present → validate ≤ balance, allocate receipt number, insert payment;
9. audit `subscription.create` (+ `payment.create`);
10. commit and return the gate-shaped result.

`201` → `{ data: { subscription, previous_subscription_id, payment, receipt, member_summary } }`

### POST `/subscriptions/:id/cancel`  🛡
`{ "reason": "member left mid-term" }` → `200`. The period stays (with a cancelled flag); payments are
**not** voided — money received is still a fact. No refund is implied.

### GET `/renewals/queue?window_days=7&include_expired=true&limit=100`
```json
{ "data": {
    "counts": { "expiring": 6, "expired": 3, "expiring_window_days": 7 },
    "expiring": [ { "member_code": "7637", "name": "…", "mobile": "…", "end_date": "2026-12-02",
                    "days_remaining": 5, "plan_code": "1M", "balance_paise": 0 } ],
    "expired":  [ { … "days_remaining": -12 … } ]
} }
```

### POST `/payments`
```json
{ "member_id": 41, "subscription_id": 118, "amount_paise": 150000,
  "method": "cash", "paid_on": "2026-11-27", "client_ref": "5d1a…",
  "reference": null, "notes": null }
```
* `subscription_id` may be `null` only for owner-recorded unallocated amounts ("other income"); the normal path
  always allocates.
* `paid_on` defaults to today (Asia/Kolkata) and may be backdated by an owner (audited).
* `422 PAYMENT_EXCEEDS_BALANCE` includes `details:{ remaining_paise, total_paise, paid_paise }`.
* Replay of the same `client_ref` → `200` + `Idempotent-Replay: true` + the original body.

`201`:
```json
{ "data": {
    "payment": { "id": 902, "receipt_no": "RE-2026-0002", "amount_paise": 150000,
                 "method": "cash", "paid_on": "2026-11-27", "subscription_id": 119 },
    "subscription": { "id": 119, "total_paise": 150000, "paid_paise": 150000, "balance_paise": 0,
                      "settlement": "paid" },
    "receipt": { "receipt_no": "RE-2026-0002", "text": "…", "wa_me_url": "https://wa.me/91…" }
} }
```

### GET `/payments/:id/receipt`
`?format=json` (default):
```json
{ "data": {
  "receipt_no": "RE-2026-0001", "paid_on": "2026-11-27", "amount_paise": 110000,
  "method": "upi", "voided": false,
  "member": { "member_code": "7637", "name": "Seralathan A", "mobile": "9876543210" },
  "period": { "plan_name": "1 Month", "start_date": "2026-11-27", "end_date": "2026-12-27" },
  "breakdown": { "price_paise": 60000, "discount_paise": 0, "admission_fee_paise": 50000,
                 "total_paise": 110000, "balance_paise": 0 },
  "gym": { "name": "RE GYM", "phone": "…", "address": "…" },
  "text": "RE GYM\nReceipt RE-2026-0001 · 27-Nov-2026\nMember: 7637 – Seralathan A\nPlan: 1 Month (27-Nov-2026 to 27-Dec-2026)\nAdmission: ₹500 · Membership: ₹600\nPaid: ₹1,100 by UPI\nBalance: ₹0\nThank you!",
  "wa_me_url": "https://wa.me/9198XXXXXXXX?text=RE%20GYM%0AReceipt…"
} }
```
`?format=text` returns the same `text` as `text/plain` (handy for debugging and for a `clipboard` fallback).
The WhatsApp URL is built server-side so a missing mobile yields `wa_me_url: null` rather than a broken link.

### POST `/payments/:id/void`  🛡
`{ "reason": "entered twice" }` → `200`. Receipt number is retained; the payment stops counting in balances and
reports immediately. Audited with before/after.

---

## 8. Rates and limits

| Scope | Limit |
|---|---|
| `POST /auth/login` | 5 / 15 min per IP+email, then `429` + lockout row |
| All API | 300 requests / min per IP |
| `POST /import/xlsx` | 3 / hour per user; file ≤ 5 MB; ≤ 5,000 rows |
| Exports | 20 / hour per user |

---

## 9. Dashboard

### GET `/dashboard/summary`
```json
{ "data": {
  "as_of": "2026-11-27",
  "members": { "total": 231, "active": 198, "expiring": 6, "expired": 27, "archived": 4,
               "new_today": 2, "new_this_month": 18 },
  "money":   { "collected_today_paise": 420000, "collected_this_month_paise": 3150000,
               "pending_paise": 60000, "pending_count": 3,
               "admission_this_month_paise": 100000,
               "revenue_this_month_paise": 3050000 },
  "renewals": { "today": 3, "this_month": 41 },
  "lists": {
    "expiring": [ { "member_code": "…", "name": "…", "end_date": "…", "days_remaining": 2 } ],
    "overdue":  [ { "member_code": "…", "name": "…", "end_date": "…", "days_remaining": -9 } ],
    "dues":     [ { "member_code": "…", "name": "…", "balance_paise": 60000 } ]
  }
} }
```
Every number is a SQL aggregate over the same tables the screens read — no client-side counting (that is what
made the legacy "today's renewals" wrong).

---

## 10. Reports

All report endpoints accept `from`/`to` (inclusive business dates) or a natural `date`/`month`, plus
`format=json|csv|xlsx` (default json). CSV/XLSX get a filename like
`re-2026-11-daily-collection-2026-11-27.xlsx`. Voided payments are excluded from totals and listed separately.

| Endpoint | Params | Returns |
|---|---|---|
| `GET /reports/daily-collection` | `date` or `from`/`to` | `total_paise`, `count`, `by_method[]`, `rows[]` (receipt, member, amount, method), `voided[]` |
| `GET /reports/monthly-revenue` | `month=YYYY-MM` or `from`/`to` | `revenue_paise`, `admissions_paise`, `memberships_paise`, `by_method[]`, `by_plan[]`, `by_day[]`, `new_members`, `renewals`, `avg_per_member_paise` |
| `GET /reports/active-members` | `date`, `format` | `count`, `rows[]` (code, name, mobile, plan, end_date, days_remaining) |
| `GET /reports/expired-members` | `date`, `format` | `count`, `rows[]` (+ `expired_days`, `last_paid_paise`) |
| `GET /reports/renewals` | `from`/`to` | `count`, `rows[]` (member, previous period, new period, amount, receipt) |
| `GET /reports/pending-payments` | `as_of` | `total_paise`, `rows[]` (member, period, total, paid, balance, days_overdue) |
| `GET /reports/admissions` | `from`/`to` 🛡 | `count`, `total_paise`, `rows[]` |

Reconciliation requirement (Phase 5 acceptance test): for any range,
`Σ rows[].amount_paise == Σ payments.amount_paise WHERE paid_on BETWEEN range AND voided_at IS NULL`.

---

## 11. Plans, settings, import/export, audit

### Plans
* `GET /plans?include_inactive=true`
* `POST /plans` `{ "code":"1M", "name":"1 Month", "duration_months":1, "duration_days":0, "price_paise":60000, "sort_order":1 }`
* `PATCH /plans/:id` — `code` is immutable; changing `price_paise` affects **future** subscriptions only
  (existing ones hold their snapshot). `is_active:false` retires without deleting.

### Settings
`GET /settings` → `{ gym:{name,address,phone}, locale:{currency,timezone},
billing:{admission_fee_paise}, membership:{expiring_window_days,grace_days}, receipt:{prefix} }`
`PATCH /settings` 🛡 — same keys; unknown key → `422`. Changes are audited and take effect immediately.

### Import — `POST /import/xlsx` 🛡  (`multipart/form-data`)
Query: `commit=true|false` (default false), `dup_mode=update|skip` (default `skip`).
Columns accepted (header matched loosely, case/space-insensitive):
`Member ID`, `Member Name`, `Mobile Number`, `Membership Plan`, `Renewal Date`, `Membership Valid Date`.
Dry run returns a report and writes nothing:
```json
{ "data": { "total_rows": 245, "valid": 240, "new": 232, "duplicates": 8, "invalid": [
    { "row": 17, "column": "Renewal Date", "message": "Unparseable date: '31/13/2026'" } ],
  "preview": [ { "row": 2, "member_code": "7637", "name": "…", "plan_code": "1M",
                 "start_date": "2026-11-27", "end_date": "2026-12-27" } ] } }
```
`commit=true` applies all valid rows in one transaction and returns `{ created, updated, skipped, invalid[] }`.
Invalid rows are **never** silently defaulted (the legacy `parseFlexibleDate → today` bug dies here).
Imported rows are `source='import'` with `amount_recorded=false` semantics: they count for membership, never
for revenue.

### Export
`GET /export/members.xlsx?status=&q=&expiry=` — same filters as the directory, styled sheet, one row per member
with current period and dues. `GET /reports/*?format=xlsx` covers the rest.

### Audit
`GET /audit?entity=member&entity_id=41&action=&from=&to=&page=` 🛡 →
`{ data: [ { at, actor_label, action, entity, entity_id, before, after } ], meta }`

---

## 12. Worked examples (copy-paste ready)

```
# 1. login
POST /api/v1/auth/login            {"email":"owner@regym.local","password":"…"}

# 2. register with admission + 1 month, paid by UPI
POST /api/v1/members
{"member_code":"7637","name":"Seralathan A","mobile":"9876543210","join_date":"2026-11-27",
 "subscription":{"plan_id":1,"start_date":"2026-11-27","admission_fee_paise":50000,
                 "payment":{"amount_paise":110000,"method":"upi","client_ref":"uuid-1"}}}

# 3. counter lookup
GET  /api/v1/gate/lookup?q=7637

# 4. quick renewal (server supplies the start date)
GET  /api/v1/members/41/renewal-defaults
POST /api/v1/members/41/subscriptions
{"plan_id":2,"payment":{"amount_paise":150000,"method":"cash","client_ref":"uuid-2"}}

# 5. share the receipt
GET  /api/v1/payments/902/receipt            → use data.wa_me_url

# 6. day close
GET  /api/v1/reports/daily-collection?date=2026-11-27&format=xlsx
```
