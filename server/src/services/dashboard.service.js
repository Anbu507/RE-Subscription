/**
 * Dashboard service.
 *
 * Rules this module exists to enforce:
 *  - every number is a SQL aggregate over the real tables, never a client guess;
 *  - a figure that cannot exist yet (subscriptions, payments) is reported as
 *    UNAVAILABLE with a reason, never as a confident zero;
 *  - the shape already reserves the sections Phase 4/5 will fill, so the UI can be
 *    wired without redesigning the contract.
 */
import { addDaysISO, addMonthsClampedISO, todayISO } from '../domain/dates.js';
import * as membersRepo from '../repositories/members.repo.js';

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
   */
  function summary({ historyMonths = 6, recentLimit = 5 } = {}) {
    const today = todayISO({ timeZone: config.timeZone, now: now() });
    const windowEnd = addDaysISO(today, config.expiringWindowDays);
    const months = lastMonths(today, historyMonths);

    const counts = membersRepo.counts(db, { today, windowEnd });
    const registrations = membersRepo.registrationStats(db, {
      today,
      monthStart: `${today.slice(0, 7)}-01`,
      weekStart: addDaysISO(today, -6),
      months,
    });

    const recentRows = membersRepo.recent(db, recentLimit);

    return {
      as_of: today,
      timezone: config.timeZone,
      expiring_window_days: config.expiringWindowDays,

      members: {
        // records
        total: counts.total,
        archived: counts.archived,
        // membership standing (derived from subscription dates)
        active: counts.activeNow,
        inactive: counts.inactiveNow,
        expiring: counts.expiring,
        expired: counts.expired,
        no_plan: counts.noPlan,
        // "active" above counts expiring as active; this is the stricter bucket
        active_not_expiring: counts.active,
      },

      registrations: {
        today: registrations.today,
        last_7_days: registrations.last7Days,
        this_month: registrations.thisMonth,
        by_month: registrations.byMonth.map((entry) => ({
          ...entry,
          label: monthLabel(entry.month),
        })),
      },

      // Sections that cannot be answered yet. Present so the UI can distinguish
      // "not built" from "zero", and so the contract does not change in Phase 4.
      subscriptions: {
        available: false,
        reason: 'Subscription tracking is built in Phase 4.',
      },
      payments: {
        available: false,
        reason: 'Payment collection is built in Phase 4.',
      },
      reports: {
        available: false,
        reason: 'Reports are built in Phase 5.',
      },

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
