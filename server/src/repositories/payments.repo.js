/**
 * Payments repository. Money received is inserted once and only ever voided
 * (ADR-0008); the database triggers refuse updates to the amount and deletes.
 */

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} payment
 */
export function insert(db, payment) {
  const result = db
    .prepare(`
      INSERT INTO payments
        (receipt_no, member_id, subscription_id, amount_paise, method, paid_on,
         client_ref, reference, notes, created_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      payment.receiptNo,
      payment.memberId,
      payment.subscriptionId ?? null,
      payment.amountPaise,
      payment.method,
      payment.paidOn,
      payment.clientRef ?? null,
      payment.reference ?? null,
      payment.notes ?? null,
      payment.createdAt,
      payment.createdBy ?? null,
    );
  return Number(result.lastInsertRowid);
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} id */
export function findById(db, id) {
  return db
    .prepare(`
      SELECT p.*, m.member_code, m.name AS member_name, m.mobile AS member_mobile
      FROM payments p
      JOIN members m ON m.id = p.member_id
      WHERE p.id = ?
    `)
    .get(id) ?? null;
}

/**
 * Idempotency lookup: a retried request must return the original payment.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} clientRef
 */
export function findByClientRef(db, clientRef) {
  if (!clientRef) return null;
  return db.prepare('SELECT * FROM payments WHERE client_ref = ?').get(clientRef) ?? null;
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} memberId */
export function listByMember(db, memberId) {
  return db
    .prepare(`
      SELECT p.*, s.plan_name, s.start_date AS period_start, s.end_date AS period_end
      FROM payments p
      LEFT JOIN subscriptions s ON s.id = p.subscription_id
      WHERE p.member_id = ?
      ORDER BY p.paid_on DESC, p.id DESC
    `)
    .all(memberId);
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} [filters]
 * @param {string} [filters.from]      business date inclusive
 * @param {string} [filters.to]        business date inclusive
 * @param {string} [filters.method]
 * @param {number} [filters.memberId]
 * @param {boolean} [filters.includeVoided]
 * @param {number} [filters.page]
 * @param {number} [filters.pageSize]
 */
export function list(db, filters = {}) {
  const where = [];
  const values = [];

  if (filters.from) {
    where.push('p.paid_on >= ?');
    values.push(filters.from);
  }
  if (filters.to) {
    where.push('p.paid_on <= ?');
    values.push(filters.to);
  }
  if (filters.method) {
    where.push('p.method = ?');
    values.push(filters.method);
  }
  if (filters.memberId) {
    where.push('p.member_id = ?');
    values.push(filters.memberId);
  }
  if (!filters.includeVoided) where.push('p.voided_at IS NULL');

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const page = Math.max(Number(filters.page) || 1, 1);
  const pageSize = Math.min(Math.max(Number(filters.pageSize) || 25, 1), 100);

  const rows = db
    .prepare(`
      SELECT p.*, m.member_code, m.name AS member_name, s.plan_name
      FROM payments p
      JOIN members m ON m.id = p.member_id
      LEFT JOIN subscriptions s ON s.id = p.subscription_id
      ${whereSql}
      ORDER BY p.paid_on DESC, p.id DESC
      LIMIT ? OFFSET ?
    `)
    .all(...values, pageSize, (page - 1) * pageSize);

  const totals = db
    .prepare(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(p.amount_paise), 0) AS amount_paise
      FROM payments p ${whereSql}
    `)
    .get(...values);

  return {
    rows,
    total: Number(totals?.total ?? 0),
    amountPaise: Number(totals?.amount_paise ?? 0),
    page,
    pageSize,
  };
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} id @param {{voidedAt:string, reason:string}} params */
export function voidPayment(db, id, { voidedAt, reason }) {
  return Number(
    db
      .prepare('UPDATE payments SET voided_at = ?, void_reason = ? WHERE id = ? AND voided_at IS NULL')
      .run(voidedAt, reason, id).changes ?? 0,
  );
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} subscriptionId */
export function paidForSubscription(db, subscriptionId) {
  const row = db
    .prepare('SELECT COALESCE(SUM(amount_paise), 0) AS paid FROM payments WHERE subscription_id = ? AND voided_at IS NULL')
    .get(subscriptionId);
  return Number(row?.paid ?? 0);
}

/**
 * Cash actually received in a business-date range (voided payments excluded).
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{from:string, to:string}} range
 */
export function totalsInRange(db, { from, to }) {
  const row = db
    .prepare(`
      SELECT COUNT(*) AS total, COALESCE(SUM(amount_paise), 0) AS amount_paise
      FROM payments
      WHERE voided_at IS NULL AND paid_on >= ? AND paid_on <= ?
    `)
    .get(from, to);
  return { count: Number(row?.total ?? 0), amountPaise: Number(row?.amount_paise ?? 0) };
}
