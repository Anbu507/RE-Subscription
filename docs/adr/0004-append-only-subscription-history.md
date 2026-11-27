# ADR-0004 — Subscriptions are append-only; the current period is derived

**Status:** Accepted · **Date:** 2026-11-27

## Context

The legacy app stores the current period **on the member row** (`renewalDate`, `validDate`) and keeps a separate
`renewals` list for history. Two sources of truth for the same fact. Consequences observed: editing a member
silently rewrote their expiry; deleting a member orphaned their renewal rows; a renewal could not be distinguished
from a correction.

## Decision

A purchased period is its own row in `subscriptions`, and **renewal creates a new row** linked by
`previous_subscription_id`. Period dates, price, discount, admission fee and plan snapshot are immutable — enforced
by database triggers, not convention (`trg_subscription_immutable`). Only `cancelled_at`/`cancel_reason`/`notes` may
change. Rows are never deleted (`trg_subscription_no_delete`); a wrong period is cancelled.

The member's current standing is **derived** (latest non-cancelled subscription by `end_date`) and its status is
computed from `end_date` vs today. Nothing stores "active"/"expired".

## Consequences

* Positive: "renewal must not overwrite history" becomes a structural property. There is no code path that can
  damage a previous period.
* Positive: subscription history, balances and receipts are reconstructible from rows that never change.
* Positive: no nightly job flipping statuses; status is correct even if nobody opens the app for a month.
* Negative: every read that needs "current" goes through a derived query (`v_member_current`) — trivial at our size,
  and cheaper than the drift it prevents.
* Negative: correcting a genuinely wrong period requires cancel + re-create, which leaves a visible trail. That is
  intentional for a money record.
* Constraint: `total_paise` is a generated column, so no code path can write an inconsistent total.

## Alternatives rejected

* **Mutable current-period columns on `members`** — the legacy design; rejected because it cannot keep history.
* **Separate `renewals` table duplicating period data** — two sources of truth again.
* **Stored `status` column updated by a cron** — drift, plus an invisible failure mode.
