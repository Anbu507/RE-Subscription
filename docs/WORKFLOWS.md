# Business Workflows — v1

Diagrams are Mermaid; a plain-text description follows each one so the flow is reviewable without a renderer.
Every workflow names its **transaction boundary** — the set of writes that must succeed or fail together.

Companions: [`API.md`](<API.md>) · [`DATA-MODEL.md`](<DATA-MODEL.md>) · [`ARCHITECTURE.md`](<ARCHITECTURE.md>)

---

## 1. Day in the life (the owner's actual loop)

```
06:00  open gym            → app already logged in (8 h rolling session)
       member at counter   → Gate: type ID → GREEN/ORANGE/RED + days left
       new joiner          → Members → Add: ID, name, mobile, plan → ₹500 + plan → receipt → WhatsApp
       renewal             → Renewals queue → tap member → plan → paid → receipt → WhatsApp
       part payment        → Payments: amount < balance → balance shown, then settled later
       day end             → Reports → Daily collection (cash vs UPI) → export if needed
21:00  close
```

Everything in that loop is at most **three taps from the dashboard**. That constraint is the UX acceptance
criterion for Phases 2–4.

---

## 2. Registration with admission fee (atomic)

```mermaid
sequenceDiagram
    autonumber
    actor S as Owner / Staff
    participant UI as Members → Add
    participant API as POST /members
    participant SVC as members.service
    participant DB as SQLite

    S->>UI: ID "7637", name, mobile, plan 1M
    UI->>API: GET /members/check-code?code=7637
    API-->>UI: available: true
    UI->>API: GET /members?q=9876543210  (duplicate hint)
    API-->>UI: no match (or warning)
    S->>UI: Save (admission ₹500 auto-filled, plan ₹600)
    UI->>API: POST /members {member, subscription{plan_id, admission_fee_paise:50000},<br/>payment{amount_paise:110000, method:"upi", client_ref:UUID}}
    API->>SVC: validate + open transaction
    SVC->>DB: INSERT member
    SVC->>DB: INSERT subscription (price 60000, admission 50000, total GENERATED 110000)
    SVC->>DB: allocate receipt RE-2026-0001
    SVC->>DB: INSERT payment (client_ref unique)
    SVC->>DB: INSERT audit_log member.create + subscription.create + payment.create
    SVC->>DB: COMMIT
    API-->>UI: 201 {member, subscription, payment, receipt{text, wa_me_url}}
    UI-->>S: green card "29 days left" + Share on WhatsApp
```

Plain text: the whole registration is **one transaction**. If the payment insert fails, no member is created —
there is no half-registered member with a dangling subscription. The receipt number is allocated inside that
same transaction, so a receipt can never exist without a payment or vice versa.

**Validation at this step:** `member_code` required + unique (case-insensitive); `name` required; `mobile`
required for new members (needed for the WhatsApp receipt) and 10 digits; plan duration > 0; price ≥ 0;
discount ≤ price; admission fee only if the member has none; `amount ≤ total`.

**Duplicate prevention is layered:**

| Layer | Mechanism |
|---|---|
| Code | DB `UNIQUE ... COLLATE NOCASE` + pre-check endpoint |
| Mobile | `409 DUPLICATE_MOBILE_WARNING` (owner may override: families share phones) |
| Name+mobile | warning only — two people genuinely can share a name |
| Import | merge by `member_code`, never by name |

---

## 3. Gate lookup (read-only, the hottest path)

```mermaid
flowchart TD
    A[Staff types 7637] --> B{Exact member_code match?}
    B -- yes --> C[Load member + latest non-cancelled subscription]
    B -- no --> D[Substring on name / mobile, limit 6]
    D --> C
    C --> E{Subscription exists?}
    E -- no --> R1[RED · No active plan<br/>+ Register / Renew button]
    E -- yes --> F{Cancelled?}
    F -- yes --> R2[RED · Cancelled]
    F -- no --> G[days_remaining = end_date − today<br/>today in Asia/Kolkata]
    G --> H{days_remaining < 0?}
    H -- yes --> I{within grace_days?}
    I -- yes --> R3[RED · Expired, grace allows entry<br/>+ Renew]
    I -- no --> R4[RED · Expired N days ago<br/>+ Renew now]
    H -- no --> J{<= expiring_window (7)?}
    J -- yes --> R5[ORANGE · N days left]
    J -- no --> R6[GREEN · ACTIVE · N days left]
    R6 --> Z[Also show: plan, expiry date, dues badge]
    R5 --> Z
    R3 --> Z
    R4 --> Z
    R1 --> Z
```

Plain text: exact-ID match wins, otherwise a 6-row fuzzy list. Status is computed, never read from a column,
so it is correct even if nobody opened the app for a month. The card shows the four things the register shows:
ID, name, plan, expiry — plus "N days left", which the paper register cannot do at a glance.

No write happens on lookup, so it works for staff even if the DB is in a read-heavy moment, and it cannot
accidentally alter a record.

---

## 4. Quick renewal (two inputs — preserved exactly)

```mermaid
flowchart TD
    A[Renewals tab / orange or red card] --> B[Tap member]
    B --> C["GET /members/:id/renewal-defaults"]
    C --> D{Expired, cancelled or no plan?}
    D -- yes --> E[Suggested start = TODAY<br/>rule: today_when_expired]
    D -- no --> F[Suggested start = current end_date + 1 day<br/>rule: day_after_expiry]
    E --> G[Owner picks plan<br/>1M ₹600 / 3M ₹1500 / 6M ₹2000 / 1Y ₹3500]
    F --> G
    G --> H["Preview: new period dates + amount due<br/>admission hidden if already charged"]
    H --> I{Confirm}
    I --> J[POST /members/:id/subscriptions<br/>plan + start + payment]
    J --> K{Overlap with existing period?}
    K -- yes --> L[409 PERIOD_OVERLAP<br/>owner may override with reason]
    L --> J
    K -- no --> M["Transaction: INSERT subscription source=renewal<br/>previous_subscription_id = old id<br/>allocate receipt, INSERT payment, audit"]
    M --> N[201 + receipt + WhatsApp share<br/>queue refreshes, card turns GREEN]
```

Plain text, exactly as the owner works today:

1. Types/selects the member (from the queue — no typing needed).
2. Picks a plan. That is the entire input.
3. Start date is already filled: **today** if the membership lapsed, **expiry + 1 day** if it is still running.
   He can change it, but he never has to.
4. Confirms amount and payment mode.
5. Gets a receipt he can send on WhatsApp.

**What changed is underneath:** the renewal is a *new* subscription row chained to the old one. The old period,
its price, its payment and its receipt stay untouched forever. In the legacy app the member row was overwritten
and history lived in a parallel list that edits and deletes could corrupt.

**Renewal date rules (decision table):**

| Member state | Default start | Allowed overrides |
|---|---|---|
| No subscription | today | any date ≥ join_date |
| Expired (end < today) | today | backdate (owner, audited) |
| Active / expiring | end_date + 1 day | backdate, gap (owner, audited) |
| Cancelled | today | — |

**Advance payment** is the same flow with a future start date (e.g. he pays for December while November is
running). The subscription exists immediately with a future period; access stays green because the gate reads
the **latest** end_date, not the current period. No credit ledger needed.

---

## 5. Recording a payment and sharing the receipt (WhatsApp)

```mermaid
sequenceDiagram
    autonumber
    actor S as Owner / Staff
    participant UI as Payment dialog
    participant API as POST /payments
    participant DB as SQLite
    participant WA as WhatsApp (share sheet)

    S->>UI: amount, method (cash/UPI), optional reference
    UI->>UI: client_ref = crypto.randomUUID()
    UI->>API: {member_id, subscription_id, amount_paise, method, client_ref}
    API->>DB: BEGIN IMMEDIATE
    DB-->>API: subscription total/paid/balance
    API->>API: amount <= balance ? else 422 PAYMENT_EXCEEDS_BALANCE
    API->>DB: duplicate client_ref? → return existing payment (200 replay)
    API->>DB: allocate receipt_no from sequences
    API->>DB: INSERT payment
    API->>DB: INSERT audit_log payment.create
    API->>DB: COMMIT
    API-->>UI: 201 {payment, subscription, receipt{text, wa_me_url}}
    UI->>UI: show balance (0 → green "PAID")
    S->>UI: Share on WhatsApp
    UI->>WA: open wa.me?text=<receipt text>, member's number
    S->>WA: send
```

Plain text: the receipt text is generated **on the server** from the row that was just committed, so it can
never disagree with the ledger. WhatsApp sharing is a deep link (`wa.me/<mobile>?text=…`) opened by the device —
no WhatsApp API, no provider cost, no message can be sent without a human pressing send. If the member has no
mobile, the receipt is still produced and can be copied or shown on screen.

**Receipt content** (fixed template, settings-driven header):

```
RE GYM
Receipt RE-2026-0001 · 27-Nov-2026
Member: 7637 – Seralathan A
Plan: 1 Month (27-Nov-2026 to 26-Dec-2026)
Admission: ₹500 · Membership: ₹600
Paid: ₹1,100 by UPI
Balance: ₹0
Thank you!
```

---

## 6. Partial payment and outstanding dues

```mermaid
flowchart TD
    A[Member renews 3M ₹1500] --> B[Pays ₹1000 cash]
    B --> C[payment 1000 allocated to the subscription]
    C --> D[settlement = partial · balance ₹500]
    D --> E[Gate/directory show a dues badge]
    E --> F[Owner later records ₹500 UPI]
    F --> G[settlement = paid · balance ₹0]
    G --> H["Reports: daily collection 1000 on day 1, 500 on day 2<br/>both count, neither overwritten"]
```

Plain text: money is recorded when it arrives, not when it is promised. The subscription is `partial` until the
sum of non-voided payments equals its total. Dues appear in the dashboard, in the pending-payments report and as
a badge on the gate card — so the owner sees them without hunting. Owner confirmed collection is normally
full-and-upfront; the partial path exists because real counters have "I'll pay the rest Friday", and today that
is written on a stray paper.

---

## 7. Correcting a mistake: void, never delete

```mermaid
flowchart LR
    A["Wrong entry: ₹1500 instead of ₹1500 cash→UPI<br/>or duplicate tap"] --> B{What is wrong?}
    B -- amount / duplicate / wrong member --> C["POST /payments/:id/void<br/>reason required, owner only"]
    C --> D[voided_at set · balances recalculated<br/>receipt number retired, not reused]
    D --> E[audit payment.void with before/after]
    B -- only the method/reference text --> C
    B -- nothing, it was right --> F[leave it]
```

Plain text: a void keeps the evidence. The receipt number stays on the books as voided, totals drop, the audit
trail explains who voided what and why. Deleting would have made the day's cash-up unexplainable.

---

## 8. Archive and restore

```mermaid
stateDiagram-v2
    [*] --> Active: register
    Active --> Archived: archive (reason required, owner only)
    Archived --> Active: restore (owner only)
    note right of Archived
      Hidden from gate + default directory
      Still visible in ALL reports and history
      Cannot be renewed or charged while archived
    end note
```

Plain text: "left the gym", "duplicate entry", "shifted city". Nothing is deleted: subscriptions, payments,
receipts and audit rows all remain, and every date-ranged report still counts him. Restoring is one click, and
it costs nothing because nothing was destroyed.

**Deliberately one state, not three.** The legacy app had "delete"; the brief asks for deactivate *and* archive.
Two states that mean "not training right now" would only confuse the counter. Archive + a free-text reason
carries the same information, and the reason is what the owner actually wants to remember.

---

## 9. Cancelling a subscription (money stays)

`POST /subscriptions/:id/cancel {reason}` (owner). The period is flagged cancelled: it stops counting as
current, the member's status falls back to the previous period or `no_plan`. **Payments are not voided and no
refund is created** — a refund policy is a separate business decision (`DECISIONS-AND-QUESTIONS.md` Q5). The
audit log records the cancellation with the dates that were in force.

---

## 10. Excel import (two phase, never silent)

```mermaid
flowchart TD
    A[Owner uploads .xlsx] --> B[POST /import/xlsx?commit=false]
    B --> C[Server parses, normalises dates/plans/mobiles]
    C --> D["Row-level report:<br/>valid · new · duplicate · invalid with reason"]
    D --> E{Owner reviews}
    E -- cancel --> X[No writes at all]
    E -- commit --> F["POST /import/xlsx?commit=true&dup_mode=skip|update"]
    F --> G[Single transaction<br/>member_code is the merge key]
    G --> H[Imported subscriptions: source=import<br/>no invented payments, no invented prices]
    H --> I["Report: created/updated/skipped/invalid + audit import.commit"]
```

Plain text: the legacy importer applied immediately and turned unparseable dates into "today". Here nothing is
written until the owner has seen exactly what will change, and invalid rows are reported, never guessed.

Rules: `Member ID` is the merge key (case-insensitive); an expiry column, if present, is respected instead of
being recomputed from the plan; `Membership Plan` maps to a plan code or the row is invalid; imported members get
`join_date` = their renewal date (documented, visible) and **no** payment rows — the app will not pretend the old
cash was recorded here.

---

## 11. One-time migration from the Google Sheet (cutover)

```mermaid
sequenceDiagram
    autonumber
    actor O as Owner
    participant CLI as scripts/import-legacy.mjs
    participant API as Apps Script (legacy)
    participant DB as SQLite (new)

    Note over O,API: Phase 6 · requires explicit written approval
    O->>API: (optional) GET members + renewals once, at a known timestamp
    API-->>CLI: rows (members, renewals)
    CLI->>CLI: dry run → report: duplicates, bad dates, orphan renewals
    O->>CLI: review + resolve
    CLI->>DB: BEGIN · members → subscriptions (source=import) → COMMIT
    CLI->>DB: verify counts, SUM(total_paise), date ranges
    O->>O: spot-check 10 members against the paper register
    Note over O,DB: Sheet becomes read-only archive; app is the system of record
```

Plain text: we do not call the production Apps Script endpoint without the owner's explicit go-ahead (project
rule). At cutover we take **one** snapshot, import it with a dry run first, and keep the Sheet frozen as an
archive. Imported members keep their exact codes and expiry dates; their historical cash is **not** fabricated —
the app marks those periods as legacy with no recorded amount, so revenue reports start honestly from cutover day
(`DECISIONS-AND-QUESTIONS.md` Q11 asks whether he wants to backfill).

---

## 12. State machines

### Subscription

```mermaid
stateDiagram-v2
    [*] --> Active: new / renewal / import
    Active --> Expiring: end_date − today ≤ window
    Expiring --> Expired: today > end_date
    Active --> Expired: today > end_date
    Expiring --> Active: early renewal closes the gap
    Expired --> Active: renewal (new row)
    Active --> Cancelled: cancel (owner)
    Expiring --> Cancelled: cancel (owner)
    note right of Expired
      No row is updated when a period
      expires — status is derived.
    end note
```

Only `Cancelled` is persisted; `Active/Expiring/Expired` are computed from `end_date` and today. That is why no
nightly job is needed and why nothing can drift.

### Member

```mermaid
stateDiagram-v2
    [*] --> Active: register
    Active --> Archived: archive(reason)
    Archived --> Active: restore
    Active --> Active: renew / pay / edit
```

### Receipt / payment

```mermaid
stateDiagram-v2
    [*] --> Paid: INSERT (receipt_no allocated)
    Paid --> Voided: void(reason)
    note right of Voided
      Row retained, excluded from balances
      and totals, receipt number never reused
    end note
```

---

## 13. Transaction boundaries

| Workflow | One transaction contains | Why |
|---|---|---|
| Register member | member + first subscription + payment + receipt seq + audit | no half-registered member |
| Renew / assign | subscription + payment + receipt seq + audit | no period without its payment |
| Record payment | payment + receipt seq + audit + balance check | no overpayment, no gap in receipt numbers |
| Void payment | payment update + audit | totals and trail stay consistent |
| Cancel subscription | subscription update + audit | status/current resolution changes atomically |
| Archive / restore | member update + audit | single visible state |
| Import commit | all rows + audit | all-or-nothing review |
| Settings update | settings row(s) + audit | receipt text/gym header changes take effect together |

---

## 14. Edge cases — and what the system does

| Situation | Behaviour |
|---|---|
| Member pays for 3 months but pays in two instalments | two payments, one subscription, `partial` → `paid`, both receipts |
| Member pays in advance while still active | early renewal with future start; access stays green (latest end_date) |
| Owner wants an odd period ("1 month + 10 days") | custom subscription with `duration_months`+`duration_days`, no plan required |
| Two members share one mobile (family) | warning, not an error; both allowed |
| Member returns after 2 years archived | restore → renew; old history intact; admission fee already charged so hidden |
| Same member renewed twice by mistake | second call overlaps → `409 PERIOD_OVERLAP`; owner sees both periods, cancels the wrong one |
| Duplicate payment tap on a slow phone | `client_ref` unique → the retry returns the original receipt, no second payment |
| Price changes next month | existing subscriptions keep their snapshot; only new sales use the new price |
| Owner marks the wrong member paid | void that payment, re-record against the right subscription |
| Host reboots / power cut | SQLite WAL + `synchronous=FULL`; committed rows survive; uncommitted roll back |
| Nobody opens the app for 3 weeks | statuses are computed on read — every card is correct the moment the app opens |
| Staff tries to void/archive/see revenue | `403 FORBIDDEN`; the button was never rendered |
| Session expires mid-renewal | `401` → login → return to the same member (return path preserved) |
| Member has no mobile | receipt still generated, `wa_me_url: null`, printable/copyable |
| Total collected looks low in a report | admission fees appear under their own line and in `/reports/admissions`; legacy rows are excluded by design |
