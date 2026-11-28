/**
 * Dashboard route. One authenticated call returns everything the dashboard
 * renders, so the screen cannot show a half-loaded mix of numbers.
 */
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/dashboard.service.js').createDashboardService>} deps.dashboardService
 */
export function createDashboardRouter({ dashboardService }) {
  const router = Router();

  router.get('/summary', requireAuth, (_req, res) => {
    res.json({ data: dashboardService.summary() });
  });

  return router;
}
