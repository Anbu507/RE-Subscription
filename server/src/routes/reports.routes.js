/**
 * Reports and export routes (Phase 5).
 *
 * Owner-only by capability: staff see today's collection and who owes money on the
 * dashboard, but revenue reporting and bulk exports are the owner's.
 */
import { Router } from 'express';
import { dailyReportQuerySchema, exportQuerySchema, queryOf, reportsQuerySchema } from '../lib/validation.js';
import { requireCapability } from '../middleware/auth.js';

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/reports.service.js').createReportsService>} deps.reportsService
 */
export function createReportsRouter({ reportsService }) {
  const router = Router();

  /** Default range: this month so far. Callers may ask for anything up to 3 years. */
  function rangeOf(req, schema) {
    const query = queryOf(schema, req);
    const today = reportsService.today();
    const from = query.from ?? `${today.slice(0, 7)}-01`;
    const to = query.to ?? today;
    return { ...query, from, to };
  }

  router.get('/summary', requireCapability('reports.revenue'), (req, res) => {
    const query = rangeOf(req, reportsQuerySchema);
    res.json({
      data: reportsService.summary({ from: query.from, to: query.to, granularity: query.granularity }),
    });
  });

  router.get('/daily', requireCapability('reports.daily'), (req, res) => {
    const query = queryOf(dailyReportQuerySchema, req);
    res.json({ data: reportsService.dailyCashUp({ date: query.date }) });
  });

  router.get('/outstanding', requireCapability('reports.pending'), (_req, res) => {
    res.json({ data: reportsService.outstanding() });
  });

  return router;
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/reports.service.js').createReportsService>} deps.reportsService
 * @param {(req: import('express').Request) => string|null} deps.clientIp
 */
export function createExportsRouter({ reportsService, clientIp }) {
  const router = Router();

  // Accepts both /exports/payments and /exports/payments.csv, because that is what
  // people (and spreadsheet apps) type.
  router.get('/:kind', requireCapability('export'), (req, res) => {
    const kind = String(req.params.kind).replace(/\.csv$/i, '');
    const query = queryOf(exportQuerySchema, req);
    const today = reportsService.today();
    const from = query.from ?? `${today.slice(0, 7)}-01`;
    const to = query.to ?? today;

    const result = reportsService.exportCsv({ kind, from, to, auth: req.auth, ip: clientIp(req) });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Export-Rows', String(result.rowCount));
    res.setHeader('Cache-Control', 'no-store');
    res.send(result.csv);
  });

  return router;
}
