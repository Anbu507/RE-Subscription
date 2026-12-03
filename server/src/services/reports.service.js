/**
 * Reports service (Phase 5).
 *
 * The owner's questions, in his words: "what came in today", "how did this month
 * go", "who still owes me", "which plan do people actually buy". Each one is one
 * method here, and each number comes from SQL over the committed rows.
 *
 * Rules kept deliberately:
 *   - cash received and value sold are reported side by side, never summed;
 *   - voided payments are shown, not netted away;
 *   - a range with no activity returns zeros for real days, so a chart never lies;
 *   - every export is audited with the range and the row count.
 */
import { AppError } from '../lib/errors.js';
import { addDaysISO, addMonthsClampedISO, diffDaysISO, todayISO } from '../domain/dates.js';
import { buildCsv, csvFileName, paiseToRupees } from '../lib/csv.js';
import * as reportsRepo from '../repositories/reports.repo.js';
import * as audit from './audit.service.js';

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Wide enough for any real question, narrow enough to stay fast and honest. */
const MAX_RANGE_DAYS = 1096;

/** A day or month, depending on how wide the range is. */
export function granularityFor(from, to) {
  const days = diffDaysISO(from, to) + 1;
  return days <= 62 ? 'daily' : 'monthly';
}

/** @param {string} from @param {string} to */
function assertRange(from, to) {
  if (from > to) {
    throw AppError.validation({ to: '"From" must not be after "To".' });
  }
  if (diffDaysISO(from, to) + 1 > MAX_RANGE_DAYS) {
    throw AppError.validation({ from: `Pick a range of ${MAX_RANGE_DAYS} days or less.` });
  }
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} config
 * @param {() => Date} now
 */
export function createReportsService({ db, config, now }) {
  const today = () => todayISO({ timeZone: config.timeZone, now: now() });
  const isoNow = () => now().toISOString();

  /** Continuous bucketed timeline, so a chart has a bar for every day/month. */
  function timeline(from, to, granularity) {
    const buckets = [];
    if (granularity === 'monthly') {
      let cursor = `${from.slice(0, 7)}-01`;
      const last = to.slice(0, 7);
      while (cursor.slice(0, 7) <= last) {
        const month = cursor.slice(0, 7);
        buckets.push({ key: month, label: `${MONTH_LABELS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}` });
        cursor = addMonthsClampedISO(cursor, 1);
      }
      return buckets;
    }

    let cursor = from;
    while (cursor <= to) {
      buckets.push({ key: cursor, label: cursor, day: Number(cursor.slice(8, 10)) });
      cursor = addDaysISO(cursor, 1);
    }
    return buckets;
  }

  /**
   * @param {{from:string, to:string, granularity?:'daily'|'monthly'}} params
   */
  function summary({ from, to, granularity }) {
    assertRange(from, to);
    const resolution = granularity ?? granularityFor(from, to);
    const buckets = timeline(from, to, resolution);

    const collected = reportsRepo.collectedInRange(db, { from, to });
    const byMethod = reportsRepo.collectedByMethod(db, { from, to });
    const voided = reportsRepo.voidedInRange(db, { from, to });
    const sold = reportsRepo.soldInRange(db, { from, to });
    const ageing = reportsRepo.outstandingAging(db, { today: today() });
    const activity = reportsRepo.activitySeries(db, { from, to, monthly: resolution === 'monthly' });

    const collectedByBucket = new Map(activity.collected.map((row) => [row.bucket, row]));
    const soldByBucket = new Map(activity.sold.map((row) => [row.bucket, row]));
    const registeredByBucket = new Map(activity.registered.map((row) => [row.bucket, row]));

    const series = buckets.map((bucket) => {
      const cash = collectedByBucket.get(bucket.key);
      const sale = soldByBucket.get(bucket.key);
      const joined = registeredByBucket.get(bucket.key);
      return {
        key: bucket.key,
        label: bucket.label,
        day: bucket.day ?? null,
        collected_paise: Number(cash?.amount_paise ?? 0),
        receipt_count: Number(cash?.count ?? 0),
        sold_paise: Number(sale?.total_paise ?? 0),
        admission_paise: Number(sale?.admission_paise ?? 0),
        memberships: Number(sale?.memberships ?? 0),
        renewals: Number(sale?.renewals ?? 0),
        registrations: Number(joined?.count ?? 0),
      };
    });

    return {
      range: {
        from,
        to,
        days: diffDaysISO(from, to) + 1,
        granularity: resolution,
        as_of: today(),
        timezone: config.timeZone,
      },
      collected: { totalPaise: collected.amountPaise, count: collected.count, by_method: byMethod },
      voided: { totalPaise: voided.amountPaise, count: voided.count },
      sold: {
        memberships: sold.memberships,
        totalPaise: sold.totalPaise,
        planPaise: sold.planPaise,
        discountPaise: sold.discountPaise,
        admissionPaise: sold.admissionPaise,
        newMemberships: sold.newMemberships,
        renewals: sold.renewals,
        otherSources: sold.otherSources,
      },
      registrations: reportsRepo.registrationsInRange(db, { from, to }),
      expiries: reportsRepo.expiriesInRange(db, { from, to }),
      plan_mix: reportsRepo.planMix(db, { from, to }),
      series,
      outstanding: buildOutstanding(ageing),
    };
  }

  /** Ageing buckets: how long the gym has been waiting for its money. */
  function buildOutstanding(rows) {
    const buckets = [
      { label: '0–7 days', min: 0, max: 7, count: 0, amount_paise: 0 },
      { label: '8–30 days', min: 8, max: 30, count: 0, amount_paise: 0 },
      { label: '31–90 days', min: 31, max: 90, count: 0, amount_paise: 0 },
      { label: 'Over 90 days', min: 91, max: Number.POSITIVE_INFINITY, count: 0, amount_paise: 0 },
    ];

    for (const row of rows) {
      const bucket =
        buckets.find((candidate) => row.days_owing >= candidate.min && row.days_owing <= candidate.max) ?? buckets[3];
      bucket.count += 1;
      bucket.amount_paise += row.balance_paise;
    }

    const total = rows.reduce((sum, row) => sum + row.balance_paise, 0);
    return {
      totalPaise: total,
      count: rows.length,
      oldest_days: rows.length > 0 ? Math.max(...rows.map((row) => row.days_owing)) : 0,
      buckets: buckets.map(({ label, count, amount_paise: amount }) => ({ label, count, amount_paise: amount })),
      debtors: rows.slice(0, 20).map((row) => ({
        member_id: row.member_id,
        member_code: row.member_code,
        name: row.name,
        mobile: row.mobile,
        subscription_id: row.subscription_id,
        start_date: row.start_date,
        end_date: row.end_date,
        balance_paise: row.balance_paise,
        paid_paise: row.paid_paise,
        total_paise: row.total_paise,
        days_owing: row.days_owing,
      })),
    };
  }

  /** The drawer at closing time: what came in, by method, with the receipts. */
  function dailyCashUp({ date }) {
    const day = date ?? today();
    const collected = reportsRepo.collectedInRange(db, { from: day, to: day });
    const voided = reportsRepo.voidedInRange(db, { from: day, to: day });
    const sold = reportsRepo.soldInRange(db, { from: day, to: day });
    const receipts = reportsRepo.receiptsOnDay(db, { date: day });

    return {
      date: day,
      timezone: config.timeZone,
      collected: { totalPaise: collected.amountPaise, count: collected.count },
      voided: { totalPaise: voided.amountPaise, count: voided.count },
      by_method: reportsRepo.collectedByMethod(db, { from: day, to: day }),
      sold: { memberships: sold.memberships, totalPaise: sold.totalPaise, admissionPaise: sold.admissionPaise },
      receipts,
    };
  }

  /** Who owes money, oldest first, with the buckets to decide whom to ring. */
  function outstanding() {
    const rows = reportsRepo.outstandingAging(db, { today: today() });
    return { as_of: today(), ...buildOutstanding(rows) };
  }

  // --- exports ---------------------------------------------------------------

  const MEMBER_COLUMNS = [
    { header: 'Member ID', key: 'member_code' },
    { header: 'Name', key: 'name' },
    { header: 'Mobile', key: 'mobile' },
    { header: 'Alternate', key: 'alt_mobile' },
    { header: 'Gender', key: 'gender' },
    { header: 'Date of birth', key: 'dob' },
    { header: 'Joined', key: 'join_date' },
    { header: 'Status', key: 'status' },
    { header: 'Plan', key: 'plan_name' },
    { header: 'Plan code', key: 'plan_code' },
    { header: 'Starts', key: 'start_date' },
    { header: 'Ends', key: 'end_date' },
    { header: 'Total (INR)', key: 'total_paise', format: (row) => paiseToRupees(row.total_paise) },
    { header: 'Paid (INR)', key: 'paid_paise', format: (row) => paiseToRupees(row.paid_paise) },
    { header: 'Balance (INR)', key: 'balance_paise', format: (row) => paiseToRupees(row.balance_paise) },
    { header: 'Address', key: 'address' },
    { header: 'Notes', key: 'notes' },
  ];

  const PAYMENT_COLUMNS = [
    { header: 'Receipt', key: 'receipt_no' },
    { header: 'Paid on', key: 'paid_on' },
    { header: 'Member ID', key: 'member_code' },
    { header: 'Member', key: 'member_name' },
    { header: 'Mobile', key: 'mobile' },
    { header: 'Plan', key: 'plan_name' },
    { header: 'Amount (INR)', key: 'amount_paise', format: (row) => paiseToRupees(row.amount_paise) },
    { header: 'Method', key: 'method' },
    { header: 'Reference', key: 'reference' },
    { header: 'Notes', key: 'notes' },
    { header: 'Voided at', key: 'voided_at' },
    { header: 'Void reason', key: 'void_reason' },
    { header: 'Recorded at', key: 'created_at' },
  ];

  const SUBSCRIPTION_COLUMNS = [
    { header: 'Member ID', key: 'member_code' },
    { header: 'Member', key: 'member_name' },
    { header: 'Plan', key: 'plan_name' },
    { header: 'Plan code', key: 'plan_code' },
    { header: 'Starts', key: 'start_date' },
    { header: 'Ends', key: 'end_date' },
    { header: 'Price (INR)', key: 'price_paise', format: (row) => paiseToRupees(row.price_paise) },
    { header: 'Discount (INR)', key: 'discount_paise', format: (row) => paiseToRupees(row.discount_paise) },
    { header: 'Admission (INR)', key: 'admission_fee_paise', format: (row) => paiseToRupees(row.admission_fee_paise) },
    { header: 'Total (INR)', key: 'total_paise', format: (row) => paiseToRupees(row.total_paise) },
    { header: 'Paid (INR)', key: 'paid_paise', format: (row) => paiseToRupees(row.paid_paise) },
    { header: 'Balance (INR)', key: 'balance_paise', format: (row) => paiseToRupees(row.balance_paise) },
    { header: 'Source', key: 'source' },
    { header: 'Cancelled at', key: 'cancelled_at' },
    { header: 'Cancel reason', key: 'cancel_reason' },
  ];

  const EXPORTS = {
    members: { columns: MEMBER_COLUMNS, audit: 'member' },
    payments: { columns: PAYMENT_COLUMNS, audit: 'payment' },
    subscriptions: { columns: SUBSCRIPTION_COLUMNS, audit: 'subscription' },
  };

  /**
   * @param {object} params
   * @param {'members'|'payments'|'subscriptions'} params.kind
   * @param {string} params.from
   * @param {string} params.to
   * @param {object} params.auth
   * @param {string|null} [params.ip]
   */
  function exportCsv({ kind, from, to, auth, ip = null }) {
    assertRange(from, to);
    const definition = EXPORTS[kind];
    if (!definition) {
      throw AppError.validation({ kind: `Export "${kind}" does not exist.` });
    }

    const rows = reportsRepo.exportRows(db, { from, to });
    const selected = rows[kind] ?? [];
    const csv = buildCsv(definition.columns, selected);

    audit.record(db, {
      at: isoNow(),
      auth,
      action: `export.${kind}`,
      entity: definition.audit,
      entityId: null,
      after: { from, to, rows: selected.length },
      ip,
    });

    return { filename: csvFileName(kind, from, to), csv, rowCount: selected.length };
  }

  return { summary, dailyCashUp, outstanding, exportCsv, today };
}
