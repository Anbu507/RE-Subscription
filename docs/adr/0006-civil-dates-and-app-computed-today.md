# ADR-0006 — Civil dates + an app-computed Asia/Kolkata "today"

**Status:** Accepted · **Date:** 2026-11-27

## Context

The legacy app has a real date bug: `new Date().toISOString()` (UTC) is compared against a locally-formatted `today`
prefix, so renewals between 00:00 and 05:30 IST are counted on the previous day. The same class of bug makes
"days remaining" off by one via `Math.round(ms / 86400000)`.

Two different kinds of time are being mixed: **a business day** ("this membership is valid until 26-Dec-2026") and
**an instant** ("this row was created at 15:41Z").

## Decision

Keep them separate and never convert between them implicitly.

| Kind | Storage | Columns |
|---|---|---|
| Business day | `TEXT 'YYYY-MM-DD'`, no timezone | `start_date`, `end_date`, `join_date`, `paid_on`, `dob` |
| Instant | `TEXT` ISO-8601 UTC with `Z` | `created_at`, `updated_at`, `cancelled_at`, `voided_at`, `expires_at`, audit `at` |

Rules:
1. "Today" is computed **in the application** for `Asia/Kolkata` (`Intl.DateTimeFormat('en-CA', {timeZone})`).
   SQLite's `date('now')` is UTC and is **banned** in queries.
2. Date arithmetic is done on `{y,m,d}` integers (`addMonthsClamped`, `addDays`) — never by parsing dates into
   `Date` objects and adding milliseconds, never with DST assumptions.
3. `days_remaining` is a calendar-day difference between two civil dates, not a millisecond division.
4. Reports group by business-day columns, never by `created_at`.
5. Tests run under `TZ=Asia/Kolkata`, `TZ=UTC` and a third zone (`America/New_York`); results must be identical.

## Consequences

* Positive: the off-by-one and midnight-cutoff classes of bug are structurally impossible.
* Positive: a member valid "until 27-Nov" gets a consistent answer regardless of server locale or DST.
* Negative: two representations must be respected at every schema change — mitigated by the naming rule and the
  three-timezone test requirement.
* Negative: the host clock can still be wrong; only the *representation* is safe. NTP is an ops concern.

## Alternatives rejected

* **Store everything as UTC instants** — "valid until 26-Dec" is not an instant; it becomes a boundary that shifts
  with the viewer's timezone.
* **Store local timestamps with an offset** — two sources of truth again, and sorting/grouping by day breaks.
* **Rely on the server's `TZ`** — correctness would depend on host configuration, which is exactly the legacy bug.
