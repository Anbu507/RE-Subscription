/**
 * Date, status and money domain tests.
 *
 * These run identically under any host timezone. `server/scripts/test-tz.mjs`
 * proves that by re-running the whole suite under Asia/Kolkata, UTC and
 * America/New_York.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysISO,
  addMonthsClampedISO,
  diffDaysISO,
  endDateFor,
  formatDisplayDate,
  isValidISODate,
  parseFlexibleDate,
  parseISODate,
  renewalStartDate,
  todayISO,
} from '../src/domain/dates.js';
import { computeMembershipStatus, statusColour } from '../src/domain/status.js';
import { formatINR, MAX_AMOUNT_PAISE, rupeesToPaise } from '../src/domain/money.js';

const TZ = 'Asia/Kolkata';

test('todayISO computes the business day in the requested zone, independent of host TZ', () => {
  // 20:00 UTC is already the next calendar day in India.
  const eveningUTC = new Date('2026-11-27T20:00:00.000Z');
  assert.equal(todayISO({ timeZone: TZ, now: eveningUTC }), '2026-11-28');
  assert.equal(todayISO({ timeZone: 'UTC', now: eveningUTC }), '2026-11-27');
  assert.equal(todayISO({ timeZone: 'America/New_York', now: eveningUTC }), '2026-11-27');

  // 00:30 UTC is 06:00 IST the same day, but still the previous day in New York.
  const earlyUTC = new Date('2026-11-27T00:30:00.000Z');
  assert.equal(todayISO({ timeZone: TZ, now: earlyUTC }), '2026-11-27');
  assert.equal(todayISO({ timeZone: 'America/New_York', now: earlyUTC }), '2026-11-26');
});

test('todayISO ignores process.env.TZ (the legacy bug: UTC timestamp vs local day)', () => {
  const instant = new Date('2026-11-27T20:15:00.000Z');
  const before = todayISO({ timeZone: TZ, now: instant });
  const originalTZ = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    assert.equal(todayISO({ timeZone: TZ, now: instant }), before);
  } finally {
    if (originalTZ === undefined) delete process.env.TZ;
    else process.env.TZ = originalTZ;
  }
});

test('parseISODate rejects impossible and malformed dates', () => {
  assert.deepEqual(parseISODate('2026-11-27'), { y: 2026, m: 11, d: 27 });
  assert.equal(parseISODate('2026-02-30'), null);
  assert.equal(parseISODate('2026-13-01'), null);
  assert.equal(parseISODate('27-11-2026'), null);
  assert.equal(parseISODate('2026-1-1'), null);
  assert.equal(parseISODate(''), null);
  assert.equal(parseISODate(null), null);
  assert.equal(isValidISODate('2028-02-29'), true);
  assert.equal(isValidISODate('2026-02-29'), false);
});

test('addMonthsClampedISO clamps to the end of the target month', () => {
  assert.equal(addMonthsClampedISO('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsClampedISO('2028-01-31', 1), '2028-02-29', 'leap year');
  assert.equal(addMonthsClampedISO('2026-03-31', 1), '2026-04-30');
  assert.equal(addMonthsClampedISO('2026-11-27', 1), '2026-12-27');
  assert.equal(addMonthsClampedISO('2026-11-27', 3), '2027-02-27');
  assert.equal(addMonthsClampedISO('2026-11-27', 12), '2027-11-27');
  assert.equal(addMonthsClampedISO('2026-12-15', 1), '2027-01-15', 'year rollover');
  assert.equal(addMonthsClampedISO('2026-01-15', -1), '2025-12-15', 'negative months');
});

test('addDaysISO works across month, year and leap boundaries', () => {
  assert.equal(addDaysISO('2026-11-27', 45), '2027-01-11');
  assert.equal(addDaysISO('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysISO('2028-02-28', 1), '2028-02-29');
  assert.equal(addDaysISO('2026-03-01', -1), '2026-02-28');
});

test('endDateFor preserves the legacy expiry rule exactly (inclusive end date)', () => {
  // A 1-month plan starting 27 Nov is valid THROUGH 27 Dec (legacy addCalendarMonths).
  assert.equal(endDateFor('2026-11-27', { months: 1, days: 0 }), '2026-12-27');
  assert.equal(endDateFor('2026-11-27', { months: 3, days: 0 }), '2027-02-27');
  assert.equal(endDateFor('2026-11-27', { months: 6, days: 0 }), '2027-05-27');
  assert.equal(endDateFor('2026-11-27', { months: 12, days: 0 }), '2027-11-27');
  assert.equal(endDateFor('2026-01-31', { months: 1, days: 0 }), '2026-02-28');

  // Custom durations: months first (with clamp), then extra days.
  assert.equal(endDateFor('2026-11-27', { months: 0, days: 45 }), '2027-01-11');
  assert.equal(endDateFor('2026-11-27', { months: 1, days: 10 }), '2027-01-06');
  assert.equal(endDateFor('2026-01-31', { months: 1, days: 1 }), '2026-03-01', 'clamp then add day');

  assert.throws(() => endDateFor('2026-11-27', { months: 0, days: 0 }), /non-zero duration/);
  assert.throws(() => endDateFor('nonsense', { months: 1 }), /valid ISO date/);
});

test('diffDaysISO counts calendar days between civil dates', () => {
  assert.equal(diffDaysISO('2026-11-27', '2026-12-27'), 30);
  assert.equal(diffDaysISO('2026-12-27', '2026-11-27'), -30);
  assert.equal(diffDaysISO('2026-11-27', '2026-11-27'), 0);
  assert.equal(diffDaysISO('2028-02-28', '2028-03-01'), 2, 'leap day counted');
  assert.equal(diffDaysISO('2026-12-31', '2027-01-01'), 1);
});

test('renewalStartDate implements the owner rule: today if lapsed, else expiry + 1 day', () => {
  assert.deepEqual(renewalStartDate({ currentEndDate: null, today: '2026-11-27' }), {
    startDate: '2026-11-27',
    rule: 'today_when_expired',
  });
  assert.deepEqual(renewalStartDate({ currentEndDate: '2026-11-26', today: '2026-11-27' }), {
    startDate: '2026-11-27',
    rule: 'today_when_expired',
  });
  assert.deepEqual(renewalStartDate({ currentEndDate: '2026-11-27', today: '2026-11-27' }), {
    startDate: '2026-11-28',
    rule: 'day_after_expiry',
  });
  assert.deepEqual(renewalStartDate({ currentEndDate: '2026-12-27', today: '2026-11-27' }), {
    startDate: '2026-12-28',
    rule: 'day_after_expiry',
  });
});

test('formatDisplayDate produces the counter format', () => {
  assert.equal(formatDisplayDate('2026-11-27'), '27-Nov-2026');
  assert.equal(formatDisplayDate('2026-01-05'), '05-Jan-2026');
  assert.equal(formatDisplayDate(null), '-');
  assert.equal(formatDisplayDate('garbage'), 'garbage');
});

test('parseFlexibleDate returns null for garbage instead of silently using today', () => {
  assert.equal(parseFlexibleDate('2026-11-27'), '2026-11-27');
  assert.equal(parseFlexibleDate('27/11/2026'), '2026-11-27');
  assert.equal(parseFlexibleDate('27-11-2026'), '2026-11-27');
  assert.equal(parseFlexibleDate('27-Nov-2026'), '2026-11-27');
  assert.equal(parseFlexibleDate('2026-11-27T10:00:00Z'), '2026-11-27');
  // Excel serials: 45658 is the well-known serial for 2025-01-01, and the
  // 1900 leap-year bug is already baked into the 25569 offset.
  assert.equal(parseFlexibleDate(45658), '2025-01-01');
  assert.equal(parseFlexibleDate(46353), '2026-11-27');
  assert.equal(parseFlexibleDate('31/13/2026'), null, 'impossible date is reported, not guessed');
  assert.equal(parseFlexibleDate('next tuesday'), null);
  assert.equal(parseFlexibleDate(''), null);
  assert.equal(parseFlexibleDate(undefined), null);
});

test('membership status: the three colours plus the two edge labels', () => {
  const today = '2026-11-27';

  assert.deepEqual(
    computeMembershipStatus({ endDate: null, today }),
    { status: 'no_plan', daysRemaining: null, allowedIn: false },
  );
  assert.deepEqual(
    computeMembershipStatus({ endDate: '2026-11-27', cancelledAt: '2026-11-20T00:00:00.000Z', today }),
    { status: 'cancelled', daysRemaining: null, allowedIn: false },
  );
  assert.deepEqual(
    computeMembershipStatus({ endDate: '2026-11-26', today }),
    { status: 'expired', daysRemaining: -1, allowedIn: false },
  );
  assert.deepEqual(
    computeMembershipStatus({ endDate: '2026-11-27', today }),
    { status: 'expiring', daysRemaining: 0, allowedIn: true },
  );
  assert.deepEqual(
    computeMembershipStatus({ endDate: '2026-12-04', today }),
    { status: 'expiring', daysRemaining: 7, allowedIn: true },
  );
  assert.deepEqual(
    computeMembershipStatus({ endDate: '2026-12-05', today }),
    { status: 'active', daysRemaining: 8, allowedIn: true },
  );
});

test('grace days allow entry but never change the colour', () => {
  const today = '2026-11-27';
  assert.deepEqual(
    computeMembershipStatus({ endDate: '2026-11-25', today, graceDays: 3 }),
    { status: 'expired', daysRemaining: -2, allowedIn: true },
  );
  assert.deepEqual(
    computeMembershipStatus({ endDate: '2026-11-20', today, graceDays: 3 }),
    { status: 'expired', daysRemaining: -7, allowedIn: false },
  );
});

test('status colours map to the owner’s green/orange/red', () => {
  assert.equal(statusColour('active'), 'green');
  assert.equal(statusColour('expiring'), 'orange');
  assert.equal(statusColour('expired'), 'red');
  assert.equal(statusColour('no_plan'), 'red');
  assert.equal(statusColour('cancelled'), 'red');
});

test('money is integer paise and formats with Indian digit grouping', () => {
  assert.equal(formatINR(0), '₹0');
  assert.equal(formatINR(60_000), '₹600');
  assert.equal(formatINR(150_000), '₹1,500');
  assert.equal(formatINR(350_000), '₹3,500');
  assert.equal(formatINR(10_000_000), '₹1,00,000', 'lakh grouping, not 100,000');
  assert.equal(formatINR(1_234_567), '₹12,345.67');
  assert.equal(formatINR(-60_000), '-₹600');
  assert.equal(rupeesToPaise('600'), 60_000);
  assert.equal(rupeesToPaise('₹1,500'), 150_000);
  assert.equal(rupeesToPaise('99.50'), 9_950);
  assert.equal(MAX_AMOUNT_PAISE, 100_000_000);
});
