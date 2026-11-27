# Locked Decisions, Assumptions, and Questions for the Gym Master

Status: **A and B are implemented in the design documents. C needs a human answer.**

---

## A. Locked from your answers (no further discussion needed)

| # | Your answer | What it changes in the design |
|---|---|---|
| A1 | **Plans: 1M ₹600 · 3M ₹1,500 · 6M ₹2,000 · 12M ₹3,500** | Seeded as `plans` rows with codes `1M / 3M / 6M / 1Y` (legacy code `1Y` kept so his Excel files and vocabulary still work). Prices are editable in Settings; each subscription snapshots the price it was sold at |
| A2 | **Admission fee ₹500, admission only** | `subscriptions.admission_fee_paise` on the member's **first** subscription, defaulted from settings, and a partial unique index makes a second one **impossible** — not just hidden in the UI. Never appears on a renewal |
| A3 | **Payments are full** | The fast path is a single "amount = total, method, Save". Partial/advance are supported by the data model but are not on the main path — no extra steps for the normal case |
| A4 | **Owner + staff use it** | Two roles, capability matrix in `ARCHITECTURE.md` §5. Staff can register, renew, collect and share receipts; owner-only for archive, void, cancel, revenue reports, plans, settings, import/export |
| A5 | **No attendance tracking for now** | No table, no screen, no dead code. `ATTENDANCE` is recorded as an explicit extension point (`DATA-MODEL.md` §10) so adding it later does not alter a single existing table |
| A6 | **Receipts by WhatsApp** | Server renders the receipt text and a `wa.me` deep link; the owner/staff taps share and sends from their own WhatsApp. No provider, no cost, no automated messages. Works with zero mobile too (copy/show instead) |
| A7 | **Stack: React+Vite, Tailwind, Express, SQLite, REST, owner login, cloud hosting + HTTPS** | Recorded in `ARCHITECTURE.md`, with the SQLite trade-off (§8) and the PostgreSQL path (§11) documented rather than hand-waved |

**One arithmetic note, for confirmation only:** per month the plans come to ₹600 / ₹500 / ₹333 / ₹292. The step
from 3M to 6M is a 33% drop per month, the steepest in the ladder. If that is intentional, nothing to do — I only
flag it because the renewal screen will show "₹333/month" as a comparison hint, and a mis-typed price is easier
to catch now than after 200 memberships.

---

## B. Decisions I made on your behalf (change any of these now, cheaply)

| # | Decision | Why | Cost to change later |
|---|---|---|---|
| B1 | **One archive state**, not separate "deactivate" + "archive" | Two states that both mean "not training" confuse the counter; the reason field carries the distinction | Low (schema add + filter) |
| B2 | **Renewal = new subscription row** chained to the previous one | The only way "history is never overwritten" is true by construction | None — this is the core design |
| B3 | **Status is computed, never stored** | Removes the nightly-job drift class of bug entirely | Low |
| B4 | **Balance is computed** from payments | Stored balances are how gyms end up with books that don't add up | Low |
| B5 | **Members are never deleted** (DB trigger refuses) | Satisfies "historical records must remain" without relying on discipline | Very high if reversed — don't |
| B6 | **Money stored as integer paise** | No float rounding in a ledger; `₹600` travels as `60000` | Medium |
| B7 | **Member ID stays manual**, with the next free code suggested | His existing IDs (7637…) are spoken aloud and written on cards; auto-generated IDs would break the habit | Low |
| B8 | **Mobile required for new members** | The WhatsApp receipt needs it, and it is the only way to reach a member about expiry | Low |
| B9 | **7-day expiring window**, configurable in Settings | Matches the legacy behaviour and a real "renew before it lapses" habit | None (a setting) |
| B10 | **Grace period 0 days** by default | Strict red at expiry is the honest rule; a grace period is a policy decision (Q6) | None (a setting) |
| B11 | **Legacy rows imported without invented payments** | Revenue reports must not claim cash that this app never saw | Medium (backfill later is possible) |
| B12 | **Admission fee rides on the first subscription** instead of a separate charges table | One ₹500 one-time fee does not justify an invoicing subsystem | Low |
| B13 | **No React-Query/Redux/ORM** | Two lists and five forms don't need them; fewer moving parts to keep alive for years | Low |
| B14 | **Server-side sessions, not JWT** | Revocable, not XSS-exfiltratable — matters when staff phones are shared | Medium |
| B15 | **English-only UI** for v1 | Adding Tamil labels later is a copy change if the UI text is centralised (it will be) | Low |

---

## C. Questions that genuinely need the gym master

Grouped by **when** the answer is needed. Each has the default I will implement if he does not answer — so
nothing blocks on silence unless marked **blocking**.

### C1. Money rules

**Q1 — Admission fee on a returning member.** *Blocking for Phase 4.*
If a member who joined in 2023 stops for a year and comes back, does he pay the ₹500 again?
*Why it matters:* the schema forbids a second admission fee per member. If he does re-charge re-joiners, the rule
becomes "once per continuous membership", and I need the cutoff (e.g. "only if the gap is over 6 months").
*Default if unanswered:* one admission fee per member, ever.

**Q2 — Can the admission fee be waived?** *Blocking for Phase 4 (UI).*
For a friend, a bulk 1-year customer, a trainer. If yes: is it a manual override on the admission step, or a
discount field?
*Default:* owner can set the admission amount to ₹0 on the first plan, audited.

**Q3 — How are discounts expressed?**
₹ off the plan price, or extra days added, or both? (Supporting both is trivial; supporting only one keeps the
form simple.)
*Default:* ₹ off, owner-only, recorded on the subscription so the receipt shows "Discount ₹X".

**Q4 — Mid-term plan change.** *Blocking for Phase 4.*
A member on 6M wants to upgrade to a 1-year in month 2. New period starts **from today** or **from current
expiry**? And is anything credited for the unused part of the old period?
*Default:* new period starts the day after the current expiry (no refund math, no lost days); the old period
stays and is visible.

**Q5 — Refund on leaving mid-term.** *Decide before launch; does not block Phase 4.*
If a member joins for a year and leaves after 3 months, does he get money back? Pro-rata? Full? Never?
*Default:* no refund; the period is cancelled with a reason and the money stays as recorded. (If refunds exist,
the model needs a refund entity; better to decide before launch.)

### C2. Counter behaviour

**Q6 — Grace period after expiry.**
Is a member allowed in for 1–3 days past expiry ("he'll pay tomorrow"), or is it strictly red at expiry?
*Default:* strictly red, 0 grace days; configurable in Settings if he changes his mind.

**Q7 — Staff permissions.** *Blocking for Phase 4.*
Should staff be able to: (a) archive a member, (b) void a payment, (c) see total monthly revenue, (d) export
data? Today the design says **no** to all four; staff can see pending dues so they can collect.
*Why it matters:* the wrong answer is expensive in both directions — staff blocked from doing normal work, or
staff able to hide money.
*Default:* as designed (no/no/no/no).

**Q8 — Receipt sending.** Confirm that "share from the staff/owner's own WhatsApp" is enough, versus needing
automatic sending (which means a paid provider, a registered business number, and message templates).
*Default:* manual share link (`wa.me`), zero cost.

**Q9 — What goes on the receipt header?** *Blocking for Phase 4 (visual).*
Gym name + address + phone? A GST number? Any "no refund" line? Kannada/Tamil/Telugu script as well as English?
*Default:* `RE GYM` + phone from Settings, English text, no GST.

### C3. Records and migration

**Q10 — How many members are in the Sheet today, and do we migrate them?** *Blocking for Phase 6.*
Roughly how many rows (100? 500? 2,000?) and how far back do the renewals go? This sizes the import rehearsal.
Also: can he export both tabs from the Sheet himself, or does he want me to read the Apps Script endpoint once
(with his explicit approval, per the project rule)?

**Q11 — Should old cash be backfilled?**
Migrations cannot invent payments. Options: (a) start money fresh from cutover day — revenue reports begin then;
(b) he back-fills the last N months of collections from his own records; (c) leave legacy periods marked
"amount not recorded" forever (they still count as memberships).
*Default:* (a) + (c) combined; nothing is fabricated, and the app shows "legacy period — amount not recorded".

**Q12 — Member codes.**
Are all existing IDs numeric 4-digit (7637…), or are there prefixed/odd ones (`A-12`, blank, duplicated)? Any
member who has *changed* his ID in the past will collide on import, so I need to know before the dry run.

### C4. Scope fences (confirm the "not now" list)

**Q13 — Anything else the register holds that we have not listed?** e.g. locker numbers, PT (personal training)
packages with their own price, "card issued ₹100", medical/waiver notes, referral names. If one of these is
actually used daily, it is cheaper to know now than to bolt on later.
*Default:* none of the above; notes field carries free text.

**Q14 — Does the gym close for a festival month?** If he shuts for 15 days in a year and extends memberships by
that time, expiry maths changes (a "freeze" concept). If not, calendar-month maths stands.
*Default:* no freeze; calendar months only.

---

## D. What I need from him in one message, when he is ready

1. Answers to **Q1, Q2, Q4, Q7, Q9, Q10** (the blocking six).
2. Gym name, phone, address for the receipt header.
3. Either an `.xlsx` export of both Sheet tabs, or permission to read the Apps Script endpoint once.
4. Staff names + emails (passwords set by him, never sent to me).

Nothing else is required to start Phase 0 and Phase 1 — the database, auth and login flow do not depend on any of
the above.
