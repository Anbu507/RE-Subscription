/**
 * Members repository. The only place member SQL is written.
 * All statements are parameterised; identifiers never come from user input
 * (sort columns are an allowlist).
 */

const VIEW_SELECT = `
  SELECT
    v.member_id        AS id,
    v.member_code,
    v.name,
    v.mobile,
    v.member_status    AS status,
    m.alt_mobile,
    m.gender,
    m.dob,
    m.address,
    m.photo_path,
    m.join_date,
    m.archive_reason,
    m.archived_at,
    m.notes,
    m.created_at,
    m.updated_at,
    v.subscription_id,
    v.start_date,
    v.end_date,
    v.plan_code,
    v.plan_name,
    v.cancelled_at,
    COALESCE(sm.total_paise, 0)   AS total_paise,
    COALESCE(sm.paid_paise, 0)    AS paid_paise,
    COALESCE(sm.balance_paise, 0) AS balance_paise,
    EXISTS(
      SELECT 1 FROM subscriptions s2
      WHERE s2.member_id = v.member_id AND s2.admission_fee_paise > 0
    )                             AS admission_paid
  FROM v_member_current v
  JOIN members m ON m.id = v.member_id
  LEFT JOIN v_subscription_money sm ON sm.subscription_id = v.subscription_id
`;

export const SORTABLE = Object.freeze({
  code: 'v.member_code COLLATE NOCASE',
  name: 'v.name COLLATE NOCASE',
  joined: 'm.join_date',
  expiry: 'v.end_date',
});

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} member
 */
export function insert(db, member) {
  const result = db
    .prepare(`
      INSERT INTO members
        (member_code, name, mobile, alt_mobile, gender, dob, address, photo_path,
         join_date, status, notes, created_at, updated_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
    `)
    .run(
      member.memberCode,
      member.name,
      member.mobile ?? null,
      member.altMobile ?? null,
      member.gender ?? null,
      member.dob ?? null,
      member.address ?? null,
      member.photoPath ?? null,
      member.joinDate,
      member.notes ?? null,
      member.createdAt,
      member.updatedAt,
      member.createdBy ?? null,
    );
  return Number(result.lastInsertRowid);
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} id */
export function findById(db, id) {
  return db.prepare(`${VIEW_SELECT} WHERE v.member_id = ?`).get(id) ?? null;
}

/**
 * Case-insensitive because `member_code` is declared COLLATE NOCASE.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} code
 */
export function findByCode(db, code) {
  return db.prepare(`${VIEW_SELECT} WHERE v.member_code = ?`).get(String(code).trim()) ?? null;
}

/** Raw row (no joins), used by services that need the stored columns. */
export function findRawById(db, id) {
  return db.prepare('SELECT * FROM members WHERE id = ?').get(id) ?? null;
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} id
 * @param {Record<string, unknown>} patch  already allowlisted by the service
 * @param {string} updatedAt
 */
export function updateFields(db, id, patch, updatedAt) {
  const columns = Object.keys(patch);
  if (columns.length === 0) return 0;
  const assignments = columns.map((column) => `${column} = ?`).join(', ');
  const values = columns.map((column) => (patch[column] === undefined ? null : patch[column]));
  const result = db
    .prepare(`UPDATE members SET ${assignments}, updated_at = ? WHERE id = ?`)
    .run(...values, updatedAt, id);
  return Number(result.changes ?? 0);
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} id
 * @param {{archivedAt: string|null, reason: string|null, updatedAt: string}} params
 */
export function setArchived(db, id, { archivedAt, reason, updatedAt }) {
  const status = archivedAt ? 'archived' : 'active';
  return Number(
    db
      .prepare('UPDATE members SET status = ?, archived_at = ?, archive_reason = ?, updated_at = ? WHERE id = ?')
      .run(status, archivedAt, archivedAt ? reason : null, updatedAt, id).changes ?? 0,
  );
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} mobile
 * @param {number} [excludeId]
 */
export function findByMobile(db, mobile, excludeId = 0) {
  if (!mobile) return [];
  return db
    .prepare(
      `SELECT id, member_code, name, status FROM members
       WHERE mobile = ? AND id <> ? ORDER BY id LIMIT 10`,
    )
    .all(mobile, excludeId);
}

/** @param {import('node:sqlite').DatabaseSync} db */
export function suggestNextCode(db) {
  const row = db
    .prepare("SELECT member_code FROM members WHERE member_code GLOB '[0-9]*'")
    .all()
    .reduce((max, r) => {
      const n = Number.parseInt(r.member_code, 10);
      return Number.isFinite(n) && n > max ? n : max;
    }, 999);
  return String(row + 1);
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} params
 * @param {string} [params.q]
 * @param {'active'|'archived'|'all'} [params.status]
 * @param {'active'|'expiring'|'expired'|'no_plan'|'cancelled'|'any'} [params.expiry]
 * @param {string} [params.sort]
 * @param {number} [params.page]
 * @param {number} [params.pageSize]
 * @param {string} params.today
 * @param {string} params.windowEnd   today + expiring window
 * @param {boolean} [params.duesOnly]
 * @param {number} [params.memberId]  scope to one member (internal use)
 */
export function search(db, params) {
  const {
    q = '',
    status = 'active',
    expiry = 'any',
    sort = 'code',
    page = 1,
    pageSize = 25,
    today,
    windowEnd,
    duesOnly = false,
    memberId,
  } = params;

  /** @type {string[]} */
  const where = [];
  /** @type {unknown[]} */
  const values = [];

  if (memberId !== undefined) {
    where.push('v.member_id = ?');
    values.push(memberId);
  }
  if (status === 'active') where.push("v.member_status = 'active'");
  else if (status === 'archived') where.push("v.member_status = 'archived'");

  if (expiry === 'no_plan') where.push('v.end_date IS NULL');
  else if (expiry === 'expired') where.push('v.end_date IS NOT NULL AND v.end_date < ?'), values.push(today);
  else if (expiry === 'expiring')
    where.push('v.end_date >= ? AND v.end_date <= ?'), values.push(today, windowEnd);
  else if (expiry === 'active')
    where.push('v.end_date > ?'), values.push(windowEnd);
  else if (expiry === 'cancelled') where.push('v.cancelled_at IS NOT NULL');

  if (duesOnly) {
    where.push('COALESCE(sm.balance_paise, 0) > 0');
  }

  if (q && String(q).trim()) {
    const term = `%${String(q).trim().toLowerCase()}%`;
    where.push('(lower(v.member_code) LIKE ? OR lower(v.name) LIKE ? OR v.mobile LIKE ?)');
    values.push(term, term, term);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderSql = SORTABLE[sort] ?? SORTABLE.code;
  const limit = Math.min(Math.max(Number(pageSize) || 25, 1), 100);
  const offset = Math.max((Math.max(Number(page) || 1, 1) - 1) * limit, 0);

  const rows = db
    .prepare(`${VIEW_SELECT} ${whereSql} ORDER BY ${orderSql} ASC, v.member_id ASC LIMIT ? OFFSET ?`)
    .all(...values, limit, offset);

  const totalRow = db
    .prepare(`
      SELECT COUNT(*) AS total
      FROM v_member_current v
      JOIN members m ON m.id = v.member_id
      LEFT JOIN v_subscription_money sm ON sm.subscription_id = v.subscription_id
      ${whereSql}
    `)
    .get(...values);

  return { rows, total: Number(totalRow?.total ?? 0), page: Number(page) || 1, pageSize: limit };
}

/** @param {import('node:sqlite').DatabaseSync} db */
export function counts(db, { today, windowEnd }) {
  const row = db
    .prepare(`
      SELECT
        SUM(CASE WHEN member_status = 'active' THEN 1 ELSE 0 END)                                    AS total,
        SUM(CASE WHEN member_status = 'archived' THEN 1 ELSE 0 END)                                   AS archived,
        -- "active" = a subscription still valid TODAY (an expiring one counts as active)
        SUM(CASE WHEN member_status = 'active' AND end_date IS NOT NULL AND end_date >= ?
                 THEN 1 ELSE 0 END)                                                                   AS active_now,
        -- "inactive" = no subscription at all, or one that has already lapsed
        SUM(CASE WHEN member_status = 'active' AND (end_date IS NULL OR end_date < ?)
                 THEN 1 ELSE 0 END)                                                                   AS inactive_now,
        SUM(CASE WHEN member_status = 'active' AND end_date IS NOT NULL AND end_date > ?
                 THEN 1 ELSE 0 END)                                                                   AS active,
        SUM(CASE WHEN member_status = 'active' AND end_date >= ? AND end_date <= ? THEN 1 ELSE 0 END) AS expiring,
        SUM(CASE WHEN member_status = 'active' AND end_date IS NOT NULL AND end_date < ? THEN 1 ELSE 0 END) AS expired,
        SUM(CASE WHEN member_status = 'active' AND end_date IS NULL THEN 1 ELSE 0 END)                AS no_plan
      FROM v_member_current
    `)
    .get(today, today, windowEnd, today, windowEnd, today);
  return {
    total: Number(row?.total ?? 0),
    archived: Number(row?.archived ?? 0),
    activeNow: Number(row?.active_now ?? 0),
    inactiveNow: Number(row?.inactive_now ?? 0),
    active: Number(row?.active ?? 0),
    expiring: Number(row?.expiring ?? 0),
    expired: Number(row?.expired ?? 0),
    noPlan: Number(row?.no_plan ?? 0),
  };
}

/**
 * Counter lookup: exact code first, then a short fuzzy list.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{q: string, limit?: number}} params
 */
export function lookup(db, { q, limit = 6 }) {
  const term = String(q ?? '').trim();
  if (!term) return [];
  const exact = db.prepare(`${VIEW_SELECT} WHERE v.member_code = ?`).all(term);
  if (exact.length > 0) return exact;

  const lowered = `%${term.toLowerCase()}%`;
  return db
    .prepare(`
      ${VIEW_SELECT}
      WHERE lower(v.member_code) LIKE ? OR lower(v.name) LIKE ? OR v.mobile LIKE ?
      ORDER BY v.member_status = 'active' DESC, v.name COLLATE NOCASE ASC
      LIMIT ?
    `)
    .all(lowered, lowered, `%${term}%`, Math.min(Math.max(limit, 1), 20));
}

/**
 * Registration statistics, by business day. Used by the dashboard.
 * Months with no registrations are returned with count 0 (the caller does not
 * have to fill gaps), because a missing month must read as zero, not as "unknown".
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} params
 * @param {string} params.today       YYYY-MM-DD
 * @param {string} params.monthStart  first day of the current month
 * @param {string} params.weekStart   today - 6 days
 * @param {{month: string}[]} params.months  e.g. [{month:'2026-06'}, ...]
 */
export function registrationStats(db, { today, monthStart, weekStart, months }) {
  const totals = db
    .prepare(`
      SELECT
        SUM(CASE WHEN join_date = ? THEN 1 ELSE 0 END)                AS today,
        SUM(CASE WHEN join_date >= ? THEN 1 ELSE 0 END)               AS last_7_days,
        SUM(CASE WHEN join_date >= ? AND join_date <= ? THEN 1 ELSE 0 END) AS this_month,
        SUM(CASE WHEN join_date > ? THEN 1 ELSE 0 END)                AS future_dated
      FROM members
    `)
    .get(today, weekStart, monthStart, today, today);

  const rows = db
    .prepare(`
      SELECT substr(join_date, 1, 7) AS month, COUNT(*) AS count
      FROM members
      WHERE join_date >= ?
      GROUP BY month
    `)
    .all(`${months[0]?.month ?? today.slice(0, 7)}-01`);

  const byMonth = new Map(rows.map((row) => [row.month, Number(row.count ?? 0)]));

  return {
    today: Number(totals?.today ?? 0),
    last7Days: Number(totals?.last_7_days ?? 0),
    thisMonth: Number(totals?.this_month ?? 0),
    futureDated: Number(totals?.future_dated ?? 0),
    byMonth: months.map((entry) => ({ month: entry.month, count: byMonth.get(entry.month) ?? 0 })),
  };
}

/**
 * Most recently registered members (active records only), for the dashboard.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} [limit]
 */
export function recent(db, limit = 5) {
  return db
    .prepare(`
      ${VIEW_SELECT}
      WHERE v.member_status = 'active'
      ORDER BY m.join_date DESC, m.id DESC
      LIMIT ?
    `)
    .all(Math.min(Math.max(limit, 1), 20));
}
