# Phase 4 — Subscriptions, Renewals, Payments, Receipts

Status: **complete and verified** · Reviewed before Phase 5 (reports).
Earlier phases: [`PHASE-1.md`](<PHASE-1.md>) (backend) · [`PHASE-2.md`](<PHASE-2.md>) (app + dashboard).

---

## 1. What became real

The application now runs the gym's actual money loop: **register → sell a membership → take the money → hand over a
receipt → renew before it lapses → chase what is owed.**

| Capability | State |
|---|---|
| Sell a membership at registration (plan + ₹500 admission + payment, one transaction) | ✅ |
| Renew from the expiring/expired queue, start date pre-filled (day after expiry, or today if lapsed) | ✅ |
| Custom periods (months + days, or an explicit end date) | ✅ |
| Part payments, outstanding balances, and a dues list | ✅ |
| Gapless receipt numbers, receipt dialog, WhatsApp share link | ✅ |
| Void a payment (owner) without deleting the receipt | ✅ |
| Membership and payment history per member | ✅ |
| Dashboard: cash collected vs value sold, dues, expiring list | ✅ |
| Cancelling a period (owner), history preserved | ✅ |
| Reports & exports | Phase 5 |
| Plan editing from a screen (seeded plans are in place) | not built — see §9 |

---

## 2. Screenshots

New in this phase (all captured from the running app, demo data):

| File | Screen |
|---|---|
| [`11-renewals.png`](<screenshots/11-renewals.png>) | Renewal queue: expiring and expired, with counts |
| [`12-renewal-dialog.png`](<screenshots/12-renewal-dialog.png>) | Two-tap renewal: plan cards, pre-filled dates, live totals |
| [`13-payments.png`](<screenshots/13-payments.png>) | Day cash-up by method, collections list, outstanding dues |
| [`14-receipt.png`](<screenshots/14-receipt.png>) | Receipt with the WhatsApp share link and message preview |
| [`02-dashboard.png`](<screenshots/02-dashboard.png>) | Dashboard with live money, renewals and dues |
| [`04-member-profile.png`](<screenshots/04-member-profile.png>) | Profile with membership history and receipts |

---

## 3. Business rules, as implemented

1. **Expiry** = start + calendar months (clamped to month end), then custom days; the end date is the inclusive
   last valid day. `2026-12-28 + 1M + 10d = 2027-02-07`.
2. **Renewal start** = the day after the current expiry, or **today** when the membership has lapsed.
3. **A renewal is a new row**, linked by `previous_subscription_id`; the old period keeps its dates, price and
   payment. Nothing is updated in place.
4. **Admission fee once per member, ever** — enforced by a partial unique index, not just the UI. On a renewal the
   field is not even sent.
5. **No overlapping periods**; an owner can override with a written reason, which is audited.
6. **Payment ≤ outstanding balance.** A part payment is normal; the balance is computed from payments, never stored.
7. **Receipt numbers are gapless per year** (`RE-2026-0001`), allocated in the same transaction as the payment.
8. **Retry-safe payments**: the same `client_ref` returns the original receipt instead of taking money twice.
9. **Void, never delete**: the receipt stays, marked voided; the balance is owed again.
10. **Registration is atomic**: if the membership or the payment fails, the member is not created.

---

## 4. API added in this phase

| Method | Path | Purpose |
|---|---|---|
| POST | `/members/:id/subscriptions` | Assign or renew; optional inline payment → receipt |
| GET | `/members/:id/subscriptions` | Period history |
| GET | `/members/:id/renewal-defaults` | Suggested start, dues, plans, admission state |
| POST | `/subscriptions/:id/cancel` | Cancel a period (owner) |
| GET | `/renewals/queue` | Expiring + expired queue with counts |
| POST | `/payments` | Record a payment → receipt (idempotent) |
| GET | `/payments` | Collections with filters and totals |
| GET | `/payments/daily` | Day cash-up split by method |
| GET | `/payments/:id/receipt` | Receipt JSON (`?format=text` for plain text) |
| POST | `/payments/:id/void` | Void with reason (owner) |
| POST | `/members` (extended) | Now accepts an optional first `subscription` |

`GET /members/:id` now returns `subscriptions`, `payments` and a `summary` (billed, paid, outstanding, periods).

---

## 5. Dashboard money — the distinction that matters

The dashboard reports **cash received** and **value sold** separately, because they are different facts:

```
collected_today_paise       cash in the drawer today (voided excluded)
collected_this_month_paise  cash this month
pending_paise               outstanding across every open period
billed_this_month_paise     value of memberships sold this month
admission_this_month_paise  the ₹500 component of that
renewals_this_month         renewals sold
```

A member who paid ₹200 of ₹1,100 shows ₹200 collected and ₹900 pending — never ₹1,100 collected.

---

## 6. Tests

```
pnpm test                     138 backend tests, 138 pass
node web/e2e/acceptance.mjs   22 browser checks, 22 pass
build                         75 modules · 116 kB gzipped JS · 8 kB CSS
```

New backend tests (18) pin the rules above, including the three that would silently corrupt books if they broke:
*registration rolls back when the payment fails*, *a retry cannot take the money twice*, and *a void restores the
balance without deleting the receipt*.

New browser checks (4): register-with-membership-and-receipt, dashboard money equals what was collected, renew
from the queue (and still see both periods afterwards), and a part payment that is collected later.

---

## 7. Deliberate details

* **One transaction per money operation** — member + membership + payment + receipt, or nothing.
* **The receipt text is rendered on the server** from the committed rows, so the WhatsApp message can never
  disagree with the ledger.
* **WhatsApp is a deep link** (`wa.me`), not an integration: no provider, no cost, nothing sent without a human tap.
* **The renewal dialog computes a preview** of the new expiry for the counter, but the server recomputes and
  stores the authoritative dates.
* **Discounts are owner-only** in the UI and recorded on the subscription, so a receipt shows why the amount is
  lower.

---

## 8. Known limitations (deliberate)

1. **Plans are seeded, not editable from a screen.** The four plans are correct; changing a price means a small
   database update until the settings screen is built. (Existing subscriptions keep their sold price regardless.)
2. **No refunds.** Cancelling a period stops it counting as current but does not return money — a refund policy is
   a business decision that has not been made.
3. **No printed/PDF receipt**, only the on-screen view and the WhatsApp text (as agreed).
4. **Reports are Phase 5** — the dashboard shows today and this month, not arbitrary date ranges or exports.
5. **No plan-change flow** (upgrade 6M→1Y mid-term); the default rule is "new period after the current one ends",
   which the dialog already produces.
6. **Staff cannot void or discount**; that is enforced by capability, not by hiding buttons only.
7. **Single currency (INR), integer paise**, no multi-branch.

---

## 9. Phase 4 acceptance checklist

- [x] Assign subscriptions from configured plans, and custom periods
- [x] Renewal preserves every previous period and payment
- [x] Renewal start date follows the owner's rule (day after expiry / today when lapsed)
- [x] Admission fee charged once per member, enforced in the database
- [x] Overlaps blocked; owner override audited
- [x] Full, part and advance (early renewal) payments
- [x] Outstanding balance computed from payments, never stored
- [x] Payment methods: cash, UPI, card, bank, other
- [x] Receipt with a shareable WhatsApp message and a stable number
- [x] Void without deleting; balances and reports reflect it immediately
- [x] Membership + payment history on the member profile
- [x] Dashboard collects real money figures, separating cash from billed
- [x] Role rules enforced server-side (staff cannot void, cancel, archive or discount)
- [x] 138 backend tests and 22 browser checks pass
