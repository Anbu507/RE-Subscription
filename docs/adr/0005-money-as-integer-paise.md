# ADR-0005 — Money is stored and transported as integer paise

**Status:** Accepted · **Date:** 2026-11-27

## Context

The gym charges ₹600 / ₹1,500 / ₹2,000 / ₹3,500 plus a ₹500 admission fee. A ledger that sums floats eventually
disagrees with itself; a ledger that mixes rupees and paise eventually charges 100× or 1/100×. Indian currency has
no sub-paise denomination, so an integer minor unit is exact, forever.

## Decision

Every monetary value is an **INTEGER count of paise** (₹600 → `60000`), in the database, in the API, and in domain
helpers. Every column carries the `_paise` suffix so units are unambiguous at the call site. Conversion to a
display string happens exactly once, at the edge (`web/src/lib/format.js`), and to a receipt string in
`server/src/lib/receipt.js`.

`subscriptions.total_paise` is a **generated column** (`price − discount + admission`), so a total can never be
written by application code.

## Consequences

* Positive: exact arithmetic; no rounding policy needed; sums and balances are integer-comparable in SQL and in tests.
* Positive: `discount ≤ price` is a CHECK constraint rather than a runtime hope.
* Negative: every boundary must remember the unit. Mitigated by the `_paise` suffix, zod integer validation, and a
  test that rejects non-integers.
* Negative: JSON is less readable (`110000` vs `1100.00`) — acceptable; the client formats.
* Rejected rounding rules: all supported amounts are whole rupees, so no rounding decision is required today.

## Alternatives rejected

* **REAL rupees** — binary floating point in a financial ledger is a defect waiting to happen.
* **Decimal strings** — correct but pushes arithmetic into string manipulation or a decimal library; SQLite has no
  DECIMAL type, so sums would be app-side.
* **Rupee integers** — breaks the day a ₹99.50 offer appears; adds a migration for no benefit now.
