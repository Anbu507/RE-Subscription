/**
 * Date helpers for previews in the UI.
 *
 * The server is authoritative; these exist only so a dialog can show "this period
 * ends on…" before the owner saves. The rule is intentionally identical to
 * server/src/domain/dates.js: calendar months first with month-end clamping, then
 * custom days, and the end date is the inclusive last valid day.
 */

/** @param {string} iso @returns {{y:number,m:number,d:number}|null} */
function parse(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

const pad = (value) => String(value).padStart(2, '0');

/** @param {number} y @param {number} m 1-12 */
function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * @param {string} startISO
 * @param {{months?:number, days?:number}} duration
 * @returns {string}
 */
export function endDateFor(startISO, { months = 0, days = 0 } = {}) {
  const start = parse(startISO);
  if (!start) return startISO;

  let y = start.y;
  let m = start.m;
  let d = start.d;

  if (months > 0) {
    const zeroBased = y * 12 + (m - 1) + months;
    y = Math.floor(zeroBased / 12);
    m = ((zeroBased % 12) + 12) % 12 + 1;
    d = Math.min(d, daysInMonth(y, m));
  }

  if (days > 0) {
    const next = new Date(Date.UTC(y, m - 1, d + days));
    y = next.getUTCFullYear();
    m = next.getUTCMonth() + 1;
    d = next.getUTCDate();
  }

  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Today's business date in Asia/Kolkata. */
export function todayISO() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
