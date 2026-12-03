# Phase 5 — Reports and exports

Status: **complete and verified** · Next: Phase 6 (migration, hardening, go-live).
Earlier: [`PHASE-1.md`](<PHASE-1.md>) · [`PHASE-2.md`](<PHASE-2.md>) · [`PHASE-4.md`](<PHASE-4.md>).

---

## 1. What became real

The owner can now answer the four questions he actually asks, for any range up to three years, and hand the
accountant a file that opens correctly in Excel.

| Capability | State |
|---|---|
| Cash collected, value sold, outstanding, voided — for a chosen range | ✅ |
| A day-by-day (or month-by-month) timeline, no gaps on quiet days | ✅ |
| Payment-method split and plan mix | ✅ |
| Aged outstanding dues with the debtors listed | ✅ |
| One-day cash-up with the day's receipts | ✅ |
| CSV exports: receipts, members, membership periods | ✅ |
| Every export audited (who, which range, how many rows) | ✅ |
| Owner-only reporting; staff keep the day cash-up and dues | ✅ |

---

## 2. Screenshot

[`15-reports.png`](<screenshots/15-reports.png>) — KPIs, the sold-vs-collected chart, payment methods, plans sold,
ageing buckets, debtors, and the three export buttons.

---

## 3. The numbers, and why they are shaped this way

1. **Collected ≠ sold.** Collected is cash received (`payments.amount_paise` where not voided). Sold is the value of
   the periods sold (`subscriptions.total_paise`). They are never added together, because a membership can be sold
   unpaid and cash can arrive for a period sold last month.
2. **Voided money is reported, not netted.** The day's figures show `voided` separately so the cash-up can be
   reconciled against the receipt book.
3. **Quiet days exist.** The series is built from the calendar, not from the rows, so a day with no trade is a real
   zero rather than a missing bar.
4. **Dues are aged from the period start**, because that is when the gym expected the money — not from the expiry
   date, which would make every debt look young.
5. **Granularity is chosen for you**: ≤ 62 days is daily, wider than that is monthly. It can be forced explicitly.
6. **Ranges are bounded** at 1,096 days (three years), so a typo cannot turn into a full-table scan.

---

## 4. API added

| Method | Path | Capability | Purpose |
|---|---|---|---|
| GET | `/reports/summary?from&to&granularity` | `reports.revenue` | Totals, series, plan mix, ageing |
| GET | `/reports/daily?date` | `reports.daily` | One day's cash-up and receipts |
| GET | `/reports/outstanding` | `reports.pending` | Ageing buckets and debtors |
| GET | `/exports/:kind.csv?from&to` | `export` | `members` · `payments` · `subscriptions` |

Exports respond with `Content-Disposition: attachment`, `X-Export-Rows`, and `Cache-Control: no-store`.

---

## 5. The CSV details that matter in a real office

- **UTF-8 BOM** — without it, Excel on Windows shows `à®°à¯€` instead of Tamil names and `?` instead of ₹.
- **CRLF line endings** — what Excel expects on Windows.
- **Full quoting** of any cell containing a comma, quote or newline, with quotes doubled.
- **Formula injection neutralised**: a cell beginning with `= + - @` is prefixed with `'`, so a member named
  `=HYPERLINK(...)` cannot execute in the accountant's sheet.
- **Rupees with two decimals** (`1100.00`), not paise integers — the file is for a human.
- **Complete, not paginated** — an export is the answer to the question, not page one of it.

---

## 6. Tests

```
pnpm test                     150 backend tests, 150 pass
node web/e2e/acceptance.mjs   24 browser checks, 24 pass
build                         76 modules · 119 kB gzipped JS · 8.5 kB CSS
```

New backend tests (12) and browser checks (2):

- collected and sold stay separate, including a part payment;
- a daily series has a bucket for every day, including quiet ones (and monthly for wide ranges);
- voided money is shown but not counted as cash, and the balance is owed again;
- the daily cash-up lists receipts and the method split, and a quiet day is empty rather than an error;
- dues age correctly (0–7 → 31–90 buckets) as the clock moves;
- plan mix counts what sold;
- staff are refused `/reports/summary` and all exports, but allowed `/reports/daily` and `/reports/outstanding`;
- backwards and 3-year+ ranges are refused with a field error;
- the CSV has a BOM (checked on the wire bytes), CRLF, quoted commas, doubled quotes and rupee amounts;
- unknown export kinds are refused and a successful export appears in the audit trail with its range and row count;
- the escaping rules themselves are unit-tested, including the formula-injection guard;
- in the browser: the Reports screen shows real money, an export downloads with the right filename and parseable
  content, the range presets recompute, and staff see "Reports are owner-only" with no figures or export buttons.

---

## 7. Deliberate limitations

1. **No scheduled/emailed reports.** Reports are on demand; the gym has no email habit and nothing to configure.
2. **No PDF.** CSV is what the accountant asks for; the on-screen view is what the owner reads.
3. **No custom report builder.** The four questions are fixed because they are the ones actually asked; adding a
   builder would be a product, not a feature.
4. **Revenue is recognised when a period is sold**, not spread across its months. Matching that to a cash-basis
   accountant's expectations is a Phase 6 conversation.
5. **No per-staff attribution in the UI** — the audit log has it, the reports do not break revenue down by who
   collected it.
6. **Charts are deliberately simple** (CSS bars, no chart library) and the numbers behind them are in a hidden table
   for screen readers.

---

## 8. Acceptance checklist

- [x] Choose a range and see collected, sold, outstanding and voided
- [x] Timeline with a bucket per day/month, including zeros
- [x] Payment-method split
- [x] Plan mix
- [x] Aged outstanding dues with debtor list, linked to member profiles
- [x] One-day cash-up with receipts and method split
- [x] CSV export of receipts, members and periods for the chosen range
- [x] Exports open in Excel with correct encoding, quoting and rupee amounts
- [x] Exports are audited
- [x] Owner-only reporting enforced on the server and reflected in the UI
- [x] 150 backend tests and 24 browser checks pass
