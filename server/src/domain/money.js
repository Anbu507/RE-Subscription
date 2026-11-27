/**
 * Money. Every amount in the system is an INTEGER number of paise
 * (₹600 = 60000). No floats anywhere — see ADR-0005.
 */

/** ₹10,00,000 — a sanity ceiling for a single payment or plan price. */
export const MAX_AMOUNT_PAISE = 100_000_000;

/** @param {unknown} value */
export function isPaise(value) {
  return typeof value === 'number' && Number.isInteger(value);
}

/** @param {number} paise */
export function assertPaise(paise, label = 'amount') {
  if (!isPaise(paise)) throw new TypeError(`${label} must be an integer number of paise`);
  return paise;
}

/**
 * Indian digit grouping: ₹1,00,000 (not ₹100,000).
 * @param {number} paise
 * @returns {string}
 */
export function formatINR(paise) {
  assertPaise(paise, 'paise');
  const negative = paise < 0;
  const rupees = Math.floor(Math.abs(paise) / 100);
  const fraction = Math.abs(paise) % 100;
  const grouped = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(rupees);
  const sign = negative ? '-' : '';
  return fraction === 0
    ? `${sign}₹${grouped}`
    : `${sign}₹${grouped}.${String(fraction).padStart(2, '0')}`;
}

/** `₹600` without the currency symbol, for spreadsheet exports. */
export function formatRupeesPlain(paise) {
  assertPaise(paise, 'paise');
  return (paise / 100).toFixed(2);
}

/**
 * Only for the UI's rupee input; the API itself accepts paise integers.
 * @param {string|number} rupees
 * @returns {number|null}
 */
export function rupeesToPaise(rupees) {
  const n = typeof rupees === 'number' ? rupees : Number.parseFloat(String(rupees).replace(/[₹,\s]/g, ''));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/**
 * Sum of paise with an integer assertion, so a stray float cannot sneak in.
 * @param {number[]} values
 */
export function sumPaise(values) {
  let total = 0;
  for (const value of values) total += assertPaise(value);
  return total;
}
