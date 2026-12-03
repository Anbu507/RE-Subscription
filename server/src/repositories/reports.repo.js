/**
 * Reporting queries.
 *
 * Everything here is an aggregate over the committed tables: the reports cannot
 * disagree with the ledger because they are the ledger, summed. Two rules:
 *   - voided payments never count as cash;
 *   - "collected" (money in) and "sold" (value of periods) are separate facts and
 *     are never added together.
 * Dates are civil ISO strings supplied by the caller — never date('now').
 */

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function collectedInRange(db, { from, to }) {
  const row = db
    .prepare(`
      SELECT COUNT(*) AS total, COALESCE(SUM(amount_paise), 0) AS amount_paise
      FROM payments
      WHERE voided_at IS NULL AND paid_on >= ? AND paid_on <= ?
    `)
    .get(from, to);
  return { count: Number(row?.total ?? 0), amountPaise: Number(row?.amount_paise ?? 0) };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function collectedByMethod(db, { from, to }) {
  return db
    .prepare(`
      SELECT method, COUNT(*) AS count, COALESCE(SUM(amount_paise), 0) AS amount_paise
      FROM payments
      WHERE voided_at IS NULL AND paid_on >= ? AND paid_on <= ?
      GROUP BY method
      ORDER BY amount_paise DESC
    `)
    .all(from, to)
    .map((row) => ({ method: row.method, count: Number(row.count), amountPaise: Number(row.amount_paise) }));
}

/**
 * Money that was taken and then reversed: kept visible, never netted silently.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function voidedInRange(db, { from, to }) {
  const row = db
    .prepare(`
      SELECT COUNT(*) AS total, COALESCE(SUM(amount_paise), 0) AS amount_paise
      FROM payments
      WHERE voided_at IS NOT NULL AND paid_on >= ? AND paid_on <= ?
    `)
    .get(from, to);
  return { count: Number(row?.total ?? 0), amountPaise: Number(row?.amount_paise ?? 0) };
}

/**
 * Value of the periods sold in the range, split into its components.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function soldInRange(db, { from, to }) {
  const row = db
    .prepare(`
      SELECT
        COUNT(*)                                                          AS memberships,
        COALESCE(SUM(price_paise - discount_paise), 0)                     AS plan_paise,
        COALESCE(SUM(discount_paise), 0)                                  AS discount_paise,
        COALESCE(SUM(admission_fee_paise), 0)                             AS admission_paise,
        COALESCE(SUM(total_paise), 0)                                     AS total_paise,
        SUM(CASE WHEN source = 'renewal' THEN 1 ELSE 0 END)               AS renewals,
        SUM(CASE WHEN source = 'new'     THEN 1 ELSE 0 END)               AS new_memberships,
        SUM(CASE WHEN source NOT IN ('new', 'renewal') THEN 1 ELSE 0 END) AS other_sources
      FROM subscriptions
      WHERE cancelled_at IS NULL AND start_date >= ? AND start_date <= ?
    `)
    .get(from, to);
  return {
    memberships: Number(row?.memberships ?? 0),
    planPaise: Number(row?.plan_paise ?? 0),
    discountPaise: Number(row?.discount_paise ?? 0),
    admissionPaise: Number(row?.admission_paise ?? 0),
    totalPaise: Number(row?.total_paise ?? 0),
    renewals: Number(row?.renewals ?? 0),
    newMemberships: Number(row?.new_memberships ?? 0),
    otherSources: Number(row?.other_sources ?? 0),
  };
}

/**
 * One row per day (or month, when `monthly` is true) that had any activity.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string, monthly?:boolean}} options
 */
export function activitySeries(db, { from, to, monthly = false }) {
  const bucket = monthly ? "substr(paid_on, 1, 7)" : 'paid_on';
  const collected = db
    .prepare(`
      SELECT ${bucket} AS bucket, COUNT(*) AS count, COALESCE(SUM(amount_paise), 0) AS amount_paise
      FROM payments
      WHERE voided_at IS NULL AND paid_on >= ? AND paid_on <= ?
      GROUP BY bucket
    `)
    .all(from, to);

  const soldBucket = monthly ? "substr(start_date, 1, 7)" : 'start_date';
  const sold = db
    .prepare(`
      SELECT
        ${soldBucket}                          AS bucket,
        COUNT(*)                               AS memberships,
        COALESCE(SUM(total_paise), 0)          AS total_paise,
        COALESCE(SUM(admission_fee_paise), 0)  AS admission_paise,
        SUM(CASE WHEN source = 'renewal' THEN 1 ELSE 0 END) AS renewals
      FROM subscriptions
      WHERE cancelled_at IS NULL AND start_date >= ? AND start_date <= ?
      GROUP BY bucket
    `)
    .all(from, to);

  const registeredBucket = monthly ? "substr(join_date, 1, 7)" : 'join_date';
  const registered = db
    .prepare(`
      SELECT ${registeredBucket} AS bucket, COUNT(*) AS count
      FROM members
      WHERE join_date >= ? AND join_date <= ?
      GROUP BY bucket
    `)
    .all(from, to);

  return { collected, sold, registered };
}

/**
 * Which plans are actually selling in the range.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function planMix(db, { from, to }) {
  return db
    .prepare(`
      SELECT
        plan_code,
        MAX(plan_name)               AS plan_name,
        COUNT(*)                     AS memberships,
        COALESCE(SUM(total_paise), 0) AS total_paise
      FROM subscriptions
      WHERE cancelled_at IS NULL AND start_date >= ? AND start_date <= ?
      GROUP BY plan_code
      ORDER BY memberships DESC, total_paise DESC
    `)
    .all(from, to)
    .map((row) => ({
      plan_code: row.plan_code,
      plan_name: row.plan_name,
      memberships: Number(row.memberships),
      totalPaise: Number(row.total_paise),
    }));
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function registrationsInRange(db, { from, to }) {
  const row = db.prepare('SELECT COUNT(*) AS total FROM members WHERE join_date >= ? AND join_date <= ?').get(from, to);
  return Number(row?.total ?? 0);
}

/**
 * Periods that stopped being valid inside the range (expiry = last valid day).
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function expiriesInRange(db, { from, to }) {
  const row = db
    .prepare(`
      SELECT COUNT(*) AS total
      FROM subscriptions
      WHERE cancelled_at IS NULL AND end_date >= ? AND end_date <= ?
    `)
    .get(from, to);
  return Number(row?.total ?? 0);
}

/**
 * Outstanding money, aged by how long it has been owed (since the period started,
 * because that is when the gym expects to be paid).
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{today:string}} options
 */
export function outstandingAging(db, { today }) {
  return db
    .prepare(`
      SELECT
        sm.subscription_id,
        sm.member_id,
        m.member_code,
        m.name,
        m.mobile,
        sm.start_date,
        sm.end_date,
        sm.total_paise,
        sm.paid_paise,
        sm.balance_paise,
        CAST(julianday(?) - julianday(sm.start_date) AS INTEGER) AS days_owing
      FROM v_subscription_money sm
      JOIN members m ON m.id = sm.member_id
      WHERE sm.balance_paise > 0
        AND sm.settlement <> 'cancelled'
        AND m.status <> 'archived'
      ORDER BY days_owing DESC, sm.balance_paise DESC
    `)
    .all(today)
    .map((row) => ({
      subscription_id: row.subscription_id,
      member_id: row.member_id,
      member_code: row.member_code,
      name: row.name,
      mobile: row.mobile,
      start_date: row.start_date,
      end_date: row.end_date,
      total_paise: Number(row.total_paise),
      paid_paise: Number(row.paid_paise),
      balance_paise: Number(row.balance_paise),
      days_owing: Number(row.days_owing),
    }));
}

/**
 * The receipts of a day, voided ones flagged rather than hidden, so the cash-up can
 * be audited against the book.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{date:string}} options
 */
export function receiptsOnDay(db, { date }) {
  return db
    .prepare(`
      SELECT
        p.id, p.receipt_no, p.paid_on, p.amount_paise, p.method, p.reference,
        p.voided_at, p.void_reason,
        m.member_code, m.name AS member_name,
        s.plan_name
      FROM payments p
      JOIN members m ON m.id = p.member_id
      LEFT JOIN subscriptions s ON s.id = p.subscription_id
      WHERE p.paid_on = ?
      ORDER BY p.id
    `)
    .all(date)
    .map((row) => ({
      id: row.id,
      receipt_no: row.receipt_no,
      paid_on: row.paid_on,
      amount_paise: Number(row.amount_paise),
      method: row.method,
      reference: row.reference,
      voided: Boolean(row.voided_at),
      void_reason: row.void_reason,
      member_code: row.member_code,
      member_name: row.member_name,
      plan_name: row.plan_name,
    }));
}

/**
 * Rows for the CSV exports. Deliberately unfiltered by pagination: an export is the
 * complete answer for the chosen range, not the first page of it.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function exportRows(db, { from, to }) {
  const members = db
    .prepare(`
      SELECT
        m.member_code, m.name, m.mobile, m.alt_mobile, m.gender, m.dob,
        m.join_date, m.status, m.address, m.notes,
        s.plan_code, s.plan_name, s.start_date, s.end_date,
        sm.total_paise, sm.paid_paise, sm.balance_paise
      FROM members m
      LEFT JOIN v_member_current c ON c.member_id = m.id
      LEFT JOIN subscriptions s    ON s.id = c.subscription_id
      LEFT JOIN v_subscription_money sm ON sm.subscription_id = s.id
      WHERE m.join_date >= ? AND m.join_date <= ?
      ORDER BY m.member_code
    `)
    .all(from, to);

  const payments = db
    .prepare(`
      SELECT
        p.receipt_no, p.paid_on, m.member_code, m.name AS member_name, m.mobile,
        s.plan_name, p.amount_paise, p.method, p.reference, p.notes,
        p.voided_at, p.void_reason, p.created_at
      FROM payments p
      JOIN members m ON m.id = p.member_id
      LEFT JOIN subscriptions s ON s.id = p.subscription_id
      WHERE p.paid_on >= ? AND p.paid_on <= ?
      ORDER BY p.paid_on, p.id
    `)
    .all(from, to);

  const subscriptions = db
    .prepare(`
      SELECT
        m.member_code, m.name AS member_name, s.plan_code, s.plan_name,
        s.start_date, s.end_date, s.price_paise, s.discount_paise, s.admission_fee_paise,
        s.total_paise, sm.paid_paise, sm.balance_paise, s.source,
        s.cancelled_at, s.cancel_reason
      FROM subscriptions s
      JOIN members m ON m.id = s.member_id
      JOIN v_subscription_money sm ON sm.subscription_id = s.id
      WHERE s.start_date >= ? AND s.start_date <= ?
      ORDER BY s.start_date, s.id
    `)
    .all(from, to);

  return { members, payments, subscriptions };
}
