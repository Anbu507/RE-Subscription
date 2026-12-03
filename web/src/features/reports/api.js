import { api } from '../../lib/api.js';

/** Reports and exports (Phase 5). */
export const reportsApi = {
  /** Totals, series, plan mix and ageing for a date range. */
  summary: (params) => api.get('/reports/summary', { query: params }).then((response) => response.data),

  /** One day's cash-up: totals, method split, receipts. */
  daily: (date) => api.get('/reports/daily', { query: { date } }).then((response) => response.data),

  outstanding: () => api.get('/reports/outstanding').then((response) => response.data),

  /**
   * Download a CSV. Uses a blob rather than a link so the session cookie and the
   * CSRF header are the same ones the app already uses, and so a failure surfaces as
   * an error instead of a broken download.
   * @param {'members'|'payments'|'subscriptions'} kind
   * @param {{from:string, to:string}} range
   */
  async downloadCsv(kind, { from, to }) {
    const query = new URLSearchParams({ from, to });
    const response = await fetch(`/api/v1/exports/${kind}.csv?${query}`, {
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });

    if (!response.ok) {
      let message = 'The export could not be created.';
      let code = 'EXPORT_FAILED';
      try {
        const payload = await response.json();
        message = payload?.error?.message ?? message;
        code = payload?.error?.code ?? code;
      } catch {
        /* not JSON: keep the default message */
      }
      const error = new Error(message);
      error.code = code;
      error.status = response.status;
      throw error;
    }

    const disposition = response.headers.get('content-disposition') ?? '';
    const match = /filename="([^"]+)"/.exec(disposition);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = match?.[1] ?? `${kind}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);

    return { filename: anchor.download, rows: Number(response.headers.get('x-export-rows') ?? 0) };
  },
};

/** Presets the counter actually asks for, computed in Asia/Kolkata. */
export function rangePresets(todayISOValue) {
  const [year, month] = todayISOValue.split('-').map(Number);
  const firstOfMonth = `${year}-${String(month).padStart(2, '0')}-01`;
  const pad = (value) => String(value).padStart(2, '0');

  const iso = (date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  const daysAgo = (count) => {
    const date = new Date(Date.UTC(year, month - 1, Number(todayISOValue.slice(8, 10))));
    date.setUTCDate(date.getUTCDate() - count);
    return iso(date);
  };

  const lastMonthEnd = new Date(Date.UTC(year, month - 1, 0));
  const lastMonthStart = new Date(Date.UTC(year, month - 2, 1));

  return [
    { id: 'today', label: 'Today', from: todayISOValue, to: todayISOValue },
    { id: 'week', label: 'Last 7 days', from: daysAgo(6), to: todayISOValue },
    { id: 'month', label: 'This month', from: firstOfMonth, to: todayISOValue },
    { id: 'last-month', label: 'Last month', from: iso(lastMonthStart), to: iso(lastMonthEnd) },
  ];
}
