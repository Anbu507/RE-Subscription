/**
 * Subscriptions repository.
 *
 * Append-only by design (ADR-0004): rows are inserted and, at most, cancelled.
 * Nothing here ever rewrites a period or an amount — the database triggers refuse
 * it anyway.
 */

const MONEY_JOIN = `
  LEFT JOIN v_subscription_money m ON m.subscription_id = s.id
`;

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} sub
 */
export function insert(db, sub) {
  const result = db
    .prepare(`
      INSERT INTO subscriptions
        (member_id, plan_id, plan_code, plan_name, duration_months, duration_days,
         start_date, end_date, price_paise, discount_paise, admission_fee_paise,
         source, previous_subscription_id, notes, created_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      sub.memberId,
      sub.planId ?? null,
      sub.planCode,
      sub.planName,
      sub.durationMonths,
      sub.durationDays,
      sub.startDate,
      sub.endDate,
      sub.pricePaise,
      sub.discountPaise ?? 0,
      sub.admissionFeePaise ?? 0,
      sub.source,
      sub.previousSubscriptionId ?? null,
      sub.notes ?? null,
      sub.createdAt,
      sub.createdBy ?? null,
    );
  return Number(result.lastInsertRowid);
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} id */
export function findById(db, id) {
  return db
    .prepare(`
      SELECT s.*, m.paid_paise, m.balance_paise, m.settlement
      FROM subscriptions s ${MONEY_JOIN}
      WHERE s.id = ?
    `)
    .get(id) ?? null;
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} memberId */
export function listByMember(db, memberId) {
  return db
    .prepare(`
      SELECT s.*, m.paid_paise, m.balance_paise, m.settlement
      FROM subscriptions s ${MONEY_JOIN}
      WHERE s.member_id = ?
      ORDER BY s.start_date DESC, s.id DESC
    `)
    .all(memberId);
}

/**
 * The member's current period: the non-cancelled subscription with the latest end
 * date (a future-dated renewal counts as "current" so access is never interrupted).
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} memberId
 */
export function latestForMember(db, memberId) {
  return db
    .prepare(`
      SELECT s.*, m.paid_paise, m.balance_paise, m.settlement
      FROM subscriptions s ${MONEY_JOIN}
      WHERE s.member_id = ? AND s.cancelled_at IS NULL
      ORDER BY s.end_date DESC, s.id DESC
      LIMIT 1
    `)
    .get(memberId) ?? null;
}

/**
 * Overlap check: two non-cancelled periods may not intersect.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{memberId:number, startDate:string, endDate:string, excludeId?:number}} params
 */
export function findOverlap(db, { memberId, startDate, endDate, excludeId = 0 }) {
  return db
    .prepare(`
      SELECT id, start_date, end_date, plan_name
      FROM subscriptions
      WHERE member_id = ? AND cancelled_at IS NULL AND id <> ?
        AND start_date <= ? AND end_date >= ?
      ORDER BY start_date
      LIMIT 1
    `)
    .get(memberId, excludeId, endDate, startDate) ?? null;
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} memberId */
export function hasAdmissionFee(db, memberId) {
  const row = db
    .prepare('SELECT COUNT(*) AS total FROM subscriptions WHERE member_id = ? AND admission_fee_paise > 0')
    .get(memberId);
  return Number(row?.total ?? 0) > 0;
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} id
 * @param {{cancelledAt:string, reason:string}} params
 */
export function cancel(db, id, { cancelledAt, reason }) {
  return Number(
    db
      .prepare('UPDATE subscriptions SET cancelled_at = ?, cancel_reason = ? WHERE id = ? AND cancelled_at IS NULL')
      .run(cancelledAt, reason, id).changes ?? 0,
  );
}

/**
 * Renewal queue: each active member's current period, if it ends by `windowEnd`.
 * A window function picks one row per member (ties broken by id), so a member with
 * a future-dated renewal is not queued twice.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{today:string, windowEnd:string, limit?:number}} params
 */
export function queue(db, { today, windowEnd, limit = 100 }) {
  const rows = db
    .prepare(`
      WITH ranked AS (
        SELECT s.*, ROW_NUMBER() OVER (PARTITION BY s.member_id ORDER BY s.end_date DESC, s.id DESC) AS rn
        FROM subscriptions s
        WHERE s.cancelled_at IS NULL
      )
      SELECT
        r.id AS subscription_id, r.member_id, r.start_date, r.end_date, r.plan_code, r.plan_name,
        r.total_paise, m.paid_paise, m.balance_paise, m.settlement,
        mem.member_code, mem.name, mem.mobile
      FROM ranked r
      JOIN members mem ON mem.id = r.member_id
      LEFT JOIN v_subscription_money m ON m.subscription_id = r.id
      WHERE r.rn = 1 AND mem.status = 'active' AND r.end_date <= ?
      ORDER BY r.end_date ASC
      LIMIT ?
    `)
    .all(windowEnd, Math.min(Math.max(limit, 1), 500));

  return rows.map((row) => ({
    ...row,
    bucket: row.end_date < today ? 'expired' : 'expiring',
    days_remaining: null,
  }));
}

/**
 * Members with money outstanding, newest expiry first.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} [limit]
 */
export function outstanding(db, limit = 200) {
  return db
    .prepare(`
      SELECT
        s.id AS subscription_id, s.member_id, s.start_date, s.end_date, s.plan_name,
        s.total_paise, m.paid_paise, m.balance_paise, m.settlement,
        mem.member_code, mem.name, mem.mobile, mem.status AS member_status
      FROM subscriptions s
      JOIN members mem ON mem.id = s.member_id
      LEFT JOIN v_subscription_money m ON m.subscription_id = s.id
      WHERE s.cancelled_at IS NULL AND COALESCE(m.balance_paise, 0) > 0
      ORDER BY s.end_date ASC
      LIMIT ?
    `)
    .all(Math.min(Math.max(limit, 1), 500));
}

/**
 * Value of the periods sold in a date range (billed, not necessarily collected),
 * split by source so new joiners and renewals can be reported separately.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function billedInRange(db, { from, to }) {
  const row = db
    .prepare(`
      SELECT
        COUNT(*)                                                                        AS total,
        COALESCE(SUM(total_paise), 0)                                                   AS total_paise,
        COALESCE(SUM(admission_fee_paise), 0)                                           AS admission_paise,
        SUM(CASE WHEN source = 'renewal' THEN 1 ELSE 0 END)                             AS renewals,
        SUM(CASE WHEN source <> 'renewal' THEN 1 ELSE 0 END)                            AS new_memberships
      FROM subscriptions
      WHERE cancelled_at IS NULL AND start_date >= ? AND start_date <= ?
    `)
    .get(from, to);
  return {
    count: Number(row?.total ?? 0),
    totalPaise: Number(row?.total_paise ?? 0),
    admissionPaise: Number(row?.admission_paise ?? 0),
    renewals: Number(row?.renewals ?? 0),
    newMemberships: Number(row?.new_memberships ?? 0),
  };
}

/**
 * Outstanding balance across every open period.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function outstandingTotals(db) {
  const row = db
    .prepare(`
      SELECT COUNT(*) AS total, COALESCE(SUM(balance_paise), 0) AS balance_paise
      FROM v_subscription_money
      WHERE balance_paise > 0 AND settlement <> 'cancelled'
    `)
    .get();
  return { count: Number(row?.total ?? 0), balancePaise: Number(row?.balance_paise ?? 0) };
}

/**
 * Totals used by the member profile summary.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} memberId
 */
export function moneySummaryForMember(db, memberId) {
  const row = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN s.cancelled_at IS NULL THEN s.total_paise ELSE 0 END), 0)                AS billed_paise,
        COALESCE(SUM(CASE WHEN s.cancelled_at IS NULL THEN COALESCE(m.balance_paise, 0) ELSE 0 END), 0)  AS balance_paise,
        COUNT(*)                                                                                        AS subscription_count
      FROM subscriptions s ${MONEY_JOIN}
      WHERE s.member_id = ?
    `)
    .get(memberId);
  return {
    billedPaise: Number(row?.billed_paise ?? 0),
    balancePaise: Number(row?.balance_paise ?? 0),
    subscriptionCount: Number(row?.subscription_count ?? 0),
  };
}
