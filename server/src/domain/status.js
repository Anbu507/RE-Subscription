/**
 * Membership status is DERIVED, never stored (ADR-0004). One function decides
 * the three colours the gym owner already knows, plus the two edge labels.
 *
 *   ACTIVE    green   days_remaining >  window
 *   EXPIRING  orange  0 <= days_remaining <= window
 *   EXPIRED   red     days_remaining < 0
 *   NO_PLAN   red     no subscription at all (new member, or all cancelled)
 *   CANCELLED red     the current subscription was cancelled
 *
 * The API renders these lowercase: active | expiring | expired | no_plan | cancelled.
 */
import { diffDaysISO } from './dates.js';

/** @typedef {'active'|'expiring'|'expired'|'no_plan'|'cancelled'} MembershipStatus */

/**
 * @param {object} params
 * @param {string|null} params.endDate          inclusive last valid day, or null when there is no subscription
 * @param {string|null} [params.cancelledAt]
 * @param {string} params.today                 business date in Asia/Kolkata
 * @param {number} [params.expiringWindowDays]
 * @param {number} [params.graceDays]           days after expiry during which the gate still allows entry
 * @returns {{status:MembershipStatus, daysRemaining:number|null, allowedIn:boolean}}
 */
export function computeMembershipStatus({
  endDate,
  cancelledAt = null,
  today,
  expiringWindowDays = 7,
  graceDays = 0,
}) {
  if (cancelledAt) {
    return { status: 'cancelled', daysRemaining: null, allowedIn: false };
  }
  if (!endDate) {
    return { status: 'no_plan', daysRemaining: null, allowedIn: false };
  }

  const daysRemaining = diffDaysISO(today, endDate);

  if (daysRemaining < 0) {
    const withinGrace = graceDays > 0 && -daysRemaining <= graceDays;
    return { status: 'expired', daysRemaining, allowedIn: withinGrace };
  }
  if (daysRemaining <= expiringWindowDays) {
    return { status: 'expiring', daysRemaining, allowedIn: true };
  }
  return { status: 'active', daysRemaining, allowedIn: true };
}

/**
 * Presentation label used in receipts and reports.
 * @param {MembershipStatus} status
 */
export function statusLabel(status) {
  switch (status) {
    case 'active':
      return 'Active';
    case 'expiring':
      return 'Expiring soon';
    case 'expired':
      return 'Expired';
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'No active plan';
  }
}

/** Colour bucket, so the frontend never re-implements the rule. */
export function statusColour(status) {
  if (status === 'active') return 'green';
  if (status === 'expiring') return 'orange';
  return 'red';
}
