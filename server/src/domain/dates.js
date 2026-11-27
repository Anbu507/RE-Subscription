/**
 * Civil-date arithmetic. Pure functions only: no I/O, no clock, no timezone
 * database lookups beyond Intl's formatting for "what is today in Kolkata".
 *
 * WHY THIS MODULE EXISTS
 * ----------------------
 * The legacy app mixed UTC instants with local dates and did arithmetic on
 * milliseconds, which produced off-by-one "days remaining" and counted renewals
 * on the wrong day. Here:
 *   - a business day is a string `YYYY-MM-DD` with NO timezone;
 *   - all arithmetic is integer math on {y,m,d} (or UTC midnights, which have no
 *     DST discontinuities, purely as an implementation detail);
 *   - nothing parses a date with `new Date('2026-11-27')` (that is UTC midnight
 *     and shifts a day in some zones).
 *
 * EXPIRY SEMANTICS (preserved from the legacy app)
 * ------------------------------------------------
 * `end_date` is the INCLUSIVE last valid day. A member who starts 2026-11-27 on a
 * 1-month plan is valid through 2026-12-27, and the next renewal starts 2026-12-28.
 * Adding months clamps to the end of the target month (31 Jan + 1M → 28/29 Feb),
 * then any custom days are added. This is exactly the legacy `addCalendarMonths`
 * behaviour, which is why it is kept.
 */

export const BUSINESS_TIME_ZONE = 'Asia/Kolkata';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Today's business date in a given timezone. Computed in the application, never
 * in SQL (`date('now')` is UTC and is banned — ADR-0006).
 *
 * @param {object} [options]
 * @param {string} [options.timeZone]
 * @param {Date} [options.now]
 * @returns {string} `YYYY-MM-DD`
 */
export function todayISO({ timeZone = BUSINESS_TIME_ZONE, now = new Date() } = {}) {
  // en-CA formats as YYYY-MM-DD, which is exactly the storage format.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * @param {string} value
 * @returns {{y:number,m:number,d:number}|null}
 */
export function parseISODate(value) {
  if (typeof value !== 'string') return null;
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12) return null;
  if (d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

/** @param {string} value */
export function isValidISODate(value) {
  return parseISODate(value) !== null;
}

/**
 * @param {number} y
 * @param {number} m 1-12
 * @param {number} d
 */
export function toISO(y, m, d) {
  const yy = String(y).padStart(4, '0');
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * @param {number} y
 * @param {number} m 1-12
 */
export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function toEpochDay({ y, m, d }) {
  return Date.UTC(y, m - 1, d) / MS_PER_DAY;
}

function fromEpochDay(dayNumber) {
  const date = new Date(dayNumber * MS_PER_DAY);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

/**
 * @param {string} iso
 * @param {number} days  may be negative
 * @returns {string}
 */
export function addDaysISO(iso, days) {
  const parsed = parseISODate(iso);
  if (!parsed) throw new TypeError(`Not a valid ISO date: ${iso}`);
  if (!Number.isInteger(days)) throw new TypeError('days must be an integer');
  const next = fromEpochDay(toEpochDay(parsed) + days);
  return toISO(next.y, next.m, next.d);
}

/**
 * @param {string} iso
 * @param {number} months may be negative
 * @returns {string}
 */
export function addMonthsClampedISO(iso, months) {
  const parsed = parseISODate(iso);
  if (!parsed) throw new TypeError(`Not a valid ISO date: ${iso}`);
  if (!Number.isInteger(months)) throw new TypeError('months must be an integer');
  const zeroBased = parsed.y * 12 + (parsed.m - 1) + months;
  const y = Math.floor(zeroBased / 12);
  const m = (zeroBased % 12 + 12) % 12 + 1;
  const d = Math.min(parsed.d, daysInMonth(y, m));
  return toISO(y, m, d);
}

/**
 * The inclusive last valid day of a subscription.
 *
 * Months first (with month-end clamping), then custom days.
 *
 * @param {string} startISO
 * @param {{months?:number, days?:number}} duration
 * @returns {string}
 */
export function endDateFor(startISO, { months = 0, days = 0 } = {}) {
  if (!Number.isInteger(months) || months < 0) throw new TypeError('months must be a non-negative integer');
  if (!Number.isInteger(days) || days < 0) throw new TypeError('days must be a non-negative integer');
  if (months === 0 && days === 0) throw new TypeError('A subscription needs a non-zero duration');
  let end = startISO;
  if (months > 0) end = addMonthsClampedISO(end, months);
  if (days > 0) end = addDaysISO(end, days);
  return end;
}

/**
 * Calendar-day difference `to - from`, exact for civil dates.
 * @param {string} fromISO
 * @param {string} toISO
 * @returns {number}
 */
export function diffDaysISO(fromISO, toISOValue) {
  const a = parseISODate(fromISO);
  const b = parseISODate(toISOValue);
  if (!a || !b) throw new TypeError('diffDaysISO requires two valid ISO dates');
  return toEpochDay(b) - toEpochDay(a);
}

/** @param {string} iso */
export function addOneDay(iso) {
  return addDaysISO(iso, 1);
}

/**
 * `27-Nov-2026` — the format the gym owner reads and writes on the counter.
 * @param {string|null|undefined} iso
 * @returns {string}
 */
export function formatDisplayDate(iso) {
  if (!iso) return '-';
  const parsed = parseISODate(iso);
  if (!parsed) return String(iso);
  return `${String(parsed.d).padStart(2, '0')}-${MONTHS_SHORT[parsed.m - 1]}-${parsed.y}`;
}

/**
 * Lenient parsing for imports where the source is a human-typed spreadsheet cell.
 * Returns null (never a silent fallback to today) so callers must report the row.
 *
 * Accepts: `YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`, `D-MMM-YYYY`, ISO timestamps,
 * and Excel serial day numbers.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function parseFlexibleDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Excel serial date (1900 date system), as produced by xlsx cells without formatting.
    if (value > 20000 && value < 90000) {
      const epochDay = Math.floor(value) - 25569;
      const p = fromEpochDay(epochDay);
      return toISO(p.y, p.m, p.d);
    }
    return null;
  }
  const raw = String(value).trim();
  if (!raw) return null;

  if (ISO_DATE.test(raw) && isValidISODate(raw.slice(0, 10))) {
    return raw.slice(0, 10);
  }
  const isoDateTime = /^(\d{4}-\d{2}-\d{2})[T ]/.exec(raw);
  if (isoDateTime && isValidISODate(isoDateTime[1])) return isoDateTime[1];

  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(raw);
  if (dmy) {
    const year = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    const iso = toISO(year, Number(dmy[2]), Number(dmy[1]));
    return isValidISODate(iso) ? iso : null;
  }

  const dMonY = /^(\d{1,2})[-/\s]([A-Za-z]{3,})[-/\s](\d{2,4})$/.exec(raw);
  if (dMonY) {
    const monthIndex = MONTHS_SHORT.findIndex(
      (m) => m.toLowerCase() === dMonY[2].slice(0, 3).toLowerCase(),
    );
    if (monthIndex >= 0) {
      const year = dMonY[3].length === 2 ? 2000 + Number(dMonY[3]) : Number(dMonY[3]);
      const iso = toISO(year, monthIndex + 1, Number(dMonY[1]));
      return isValidISODate(iso) ? iso : null;
    }
  }

  const ymdSlash = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(raw);
  if (ymdSlash) {
    const iso = toISO(Number(ymdSlash[1]), Number(ymdSlash[2]), Number(ymdSlash[3]));
    return isValidISODate(iso) ? iso : null;
  }

  return null;
}

/**
 * Start date for a renewal — the owner's rule, preserved exactly:
 *   - expired / cancelled / no plan  -> today
 *   - still valid                    -> the day after the current expiry
 *
 * @param {object} params
 * @param {string|null} params.currentEndDate
 * @param {string} params.today
 * @returns {{startDate:string, rule:'today_when_expired'|'day_after_expiry'}}
 */
export function renewalStartDate({ currentEndDate, today }) {
  if (!currentEndDate) return { startDate: today, rule: 'today_when_expired' };
  if (diffDaysISO(today, currentEndDate) < 0) return { startDate: today, rule: 'today_when_expired' };
  return { startDate: addOneDay(currentEndDate), rule: 'day_after_expiry' };
}
