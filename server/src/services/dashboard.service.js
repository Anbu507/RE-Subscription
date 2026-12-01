/**
 * Dashboard service.
 *
 * Rules this module enforces:
 *  - every number is a SQL aggregate over the real tables, never a client guess;
 *  - cash received and value billed are reported separately, because they are
 *    different facts (a member can owe money on a period they already hold);
 *  - a figure the system genuinely cannot produce is reported as UNAVAILABLE with a
 *    reason, never as a confident zero. Phase 4 makes subscriptions and payments
 *    available; reports stay unavailable until Phase 5.
 */
import { addDaysISO, addMonthsClampedISO, diffDaysISO, todayISO } from '../domain/dates.js';
import * as membersRepo from '../repositories/members.repo.js';
import * as paymentsRepo from '../repositories/payments.repo.js';
import * as subscriptionsRepo from '../repositories/subscriptions.repo.js';

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** @param {string} isoDate */
function monthLabel(isoDate) {
  const month = Number(isoDate.slice(5, 7));
  return MONTH_LABELS[month - 1] ?? isoDate;
}

/** Last `count` months including the current one, oldest first. */
function lastMonths(todayISOValue, count) {
  const firstOfThisMonth = `${todayISOValue.slice(0, 7)}-01`;
  const months = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const month = addMonthsClampedISO(firstOfThisMonth, -offset).slice(0, 7);
    months.push({ month, label: monthLabel(month) });
  }
  return months;
}

/**
 * @param {{db: import('node:sqlite').DatabaseSync, config: object, now: () => Date}} deps
 */
export function createDashboardService({ db, config, now }) {
  /**
   * @param {object} [options]
   * @param {number} [options.historyMonths]
   * @param {number} [options.recentLimit]
   * @param {number} [options.listLimit]
   */
  function summary({ historyMonths = 6, recentLimit = 5, listLimit = 6 } = {}) {
    const today = todayISO({ timeZone: config.timeZone, now: now() });
    const windowEnd = addDaysISO(today, config.expiringWindowDays);
    const months = lastMonths(today, historyMonths);
    const monthStart = `${today.slice(0, 7)}-01`;

    const counts = membersRepo.counts(db, { today, windowEnd });
    const registrations = membersRepo.registrationStats(db, {
      today,
      monthStart,
      weekStart: addDaysISO(today, -6),
      months,
    });
    const recentRows = membersRepo.recent(db, recentLimit);

    const collectedToday = paymentsRepo.totalsInRange(db, { from: today, to: today });
    const collectedMonth = paymentsRepo.totalsInRange(db, { from: monthStart, to: today });
    const billedMonth = subscriptionsRepo.billedInRange(db, { from: monthStart, to: today });
    const billedToday = subscriptionsRepo.billedInRange(db, { from: today, to: today });
    const outstanding = subscriptionsRepo.outstandingTotals(db);
    const queue = subscriptionsRepo.queue(db, { today, windowEnd, limit: listLimit * 4 });

    const toListItem = (row) => ({
      member_id: row.member_id,
      member_code: row.member_code,
      name: row.name,
      mobile: row.mobile,
      subscription_id: row.subscription_id,
      plan_name: row.plan_name,
      end_date: row.end_date,
      days_remaining: diffDaysISO(today, row.end_date),
      balance_paise: Number(row.balance_paise ?? 0),
    });

    const expiring = queue
      .filter((row) => row.bucket === 'expiring')
      .slice(0, listLimit)
      .map(toListItem);
    const expired = queue
      .filter((row) => row.bucket === 'expired')
      .slice(0, listLimit)
      .map(toListItem);
    const dues = subscriptionsRepo.outstanding(db, listLimit).map((row) => ({
      member_id: row.member_id,
      member_code: row.member_code,
      name: row.name,
      mobile: row.mobile,
      subscription_id: row.subscription_id,
      plan_name: row.plan_name,
      end_date: row.end_date,
      balance_paise: Number(row.balance_paise ?? 0),
      total_paise: Number(row.total_paise ?? 0),
      paid_paise: Number(row.paid_paise ?? 0),
    }));

    return {
      as_of: today,
      timezone: config.timeZone,
      expiring_window_days: config.expiringWindowDays,

      members: {
        total: counts.total,
        archived: counts.archived,
        active: counts.activeNow,
        inactive: counts.inactiveNow,
        expiring: counts.expiring,
        expired: counts.expired,
        no_plan: counts.noPlan,
        active_not_expiring: counts.active,
      },

      registrations: {
        today: registrations.today,
        last_7_days: registrations.last7Days,
        this_month: registrations.thisMonth,
        by_month: registrations.byMonth.map((entry) => ({ ...entry, label: monthLabel(entry.month) })),
      },

      money: {
        // Cash actually received (voided payments excluded).
        collected_today_paise: collectedToday.amountPaise,
        collected_today_count: collectedToday.count,
        collected_this_month_paise: collectedMonth.amountPaise,
        collected_this_month_count: collectedMonth.count,
        // Value of memberships sold — different from cash, shown separately.
        billed_today_paise: billedToday.totalPaise,
        billed_this_month_paise: billedMonth.totalPaise,
        admission_this_month_paise: billedMonth.admissionPaise,
        memberships_this_month: billedMonth.count,
        renewals_this_month: billedMonth.renewals,
        new_memberships_this_month: billedMonth.newMemberships,
        // Outstanding dues across all open periods.
        pending_paise: outstanding.balancePaise,
        pending_count: outstanding.count,
      },

      subscriptions: { available: true },
      payments: { available: true },
      reports: { available: false, reason: 'Reports are built in Phase 5.' },

      lists: { expiring, expired, dues },

      recent_members: recentRows.map((row) => ({
        id: row.id,
        member_code: row.member_code,
        name: row.name,
        mobile: row.mobile,
        join_date: row.join_date,
        status: row.status,
      })),
    };
  }

  return { summary };
}
