/**
 * Presentation formatting. Money and dates arrive from the API already correct
 * (integer paise, civil ISO dates); this module only turns them into words.
 */

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** ₹1,00,000 with Indian digit grouping. */
export function formatINR(paise) {
  if (paise === null || paise === undefined || Number.isNaN(Number(paise))) return '—';
  const value = Number(paise);
  const negative = value < 0;
  const rupees = Math.floor(Math.abs(value) / 100);
  const fraction = Math.abs(value) % 100;
  const grouped = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(rupees);
  const sign = negative ? '−' : '';
  return fraction === 0 ? `${sign}₹${grouped}` : `${sign}₹${grouped}.${String(fraction).padStart(2, '0')}`;
}

/** `2026-11-27` → `27 Nov 2026` */
export function formatDate(iso) {
  if (!iso) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  if (!match) return String(iso);
  const [, year, month, day] = match;
  return `${Number(day)} ${MONTHS_SHORT[Number(month) - 1]} ${year}`;
}

/** `2026-11-27` → `27 Nov` (same-year context) */
export function formatDateShort(iso) {
  if (!iso) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  if (!match) return String(iso);
  return `${Number(match[3])} ${MONTHS_SHORT[Number(match[2]) - 1]}`;
}

/** `2026-11` → `November 2026` */
export function formatMonth(monthKey) {
  if (!monthKey) return '—';
  const [year, month] = String(monthKey).split('-');
  return `${MONTHS_LONG[Number(month) - 1] ?? month} ${year}`;
}

/** `2026-11-27T16:17:16.503Z` → `27 Nov 2026, 9:47 pm` in the gym's timezone */
export function formatDateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/** Today's business date in Asia/Kolkata, as `YYYY-MM-DD`. */
export function todayISO() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** A friendly long date for the header, e.g. `Friday, 27 November 2026`. */
export function formatTodayLong() {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

/** `29 days left`, `Expired 3 days ago`, `No active plan`. */
export function daysRemainingLabel(days) {
  if (days === null || days === undefined) return '—';
  if (days === 0) return 'Expires today';
  if (days < 0) return `Expired ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago`;
  return `${days} day${days === 1 ? '' : 's'} left`;
}

/**
 * Membership status vocabulary, shared by every screen so the gate card, the
 * directory and the dashboard never disagree.
 */
export const STATUS_META = {
  active: { label: 'Active', tone: 'positive', description: 'Membership is valid.' },
  expiring: { label: 'Expiring soon', tone: 'attention', description: 'Membership expires within the warning window.' },
  expired: { label: 'Expired', tone: 'danger', description: 'Membership has lapsed.' },
  no_plan: { label: 'No active plan', tone: 'danger', description: 'No subscription on record.' },
  cancelled: { label: 'Cancelled', tone: 'danger', description: 'Subscription was cancelled.' },
};

export function statusMeta(status) {
  return STATUS_META[status] ?? { label: status ?? 'Unknown', tone: 'neutral', description: '' };
}

/** `Seralathan A` → `SA` */
export function initials(name) {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function pluralise(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Formats a number with Indian grouping (2,431). */
export function formatCount(value) {
  return new Intl.NumberFormat('en-IN').format(Number(value ?? 0));
}
