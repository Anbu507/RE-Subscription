/**
 * Owner-only administration routes: user accounts, settings, plans, audit trail.
 */
import { Router } from 'express';
import { z } from 'zod';
import {
  bodyOf,
  createUserSchema,
  idParam,
  pageNumber,
  pageSize,
  patchUserSchema,
  queryOf,
  resetPasswordSchema,
} from '../lib/validation.js';
import { requireCapability } from '../middleware/auth.js';
import { MAX_AMOUNT_PAISE } from '../domain/money.js';

const settingsPatchSchema = z
  .object({
    'gym.name': z.string().trim().min(1).max(80).optional(),
    'gym.address': z.string().trim().max(300).optional(),
    'gym.phone': z.string().trim().max(20).optional(),
    'locale.currency': z.literal('INR').optional(),
    'locale.timezone': z.literal('Asia/Kolkata').optional(),
    'billing.admission_fee_paise': z.number().int().min(0).max(MAX_AMOUNT_PAISE).optional(),
    'membership.expiring_window_days': z.number().int().min(0).max(60).optional(),
    'membership.grace_days': z.number().int().min(0).max(60).optional(),
    'receipt.prefix': z.string().trim().min(1).max(6).optional(),
  })
  .strict();

const auditQuerySchema = z
  .object({
    entity: z.enum(['member', 'subscription', 'payment', 'plan', 'settings', 'user', 'auth']).optional(),
    entity_id: z.string().trim().max(40).optional(),
    action: z.string().trim().max(60).optional(),
    from: z.string().trim().max(40).optional(),
    to: z.string().trim().max(40).optional(),
    page: pageNumber,
    page_size: pageSize,
  })
  .strict();

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/users.service.js').createUsersService>} deps.usersService
 * @param {ReturnType<typeof import('../services/settings.service.js').createSettingsService>} deps.settingsService
 * @param {{list: Function}} deps.plansRepo
 * @param {{list: Function}} deps.auditService
 * @param {(req: import('express').Request) => string|null} deps.clientIp
 */
export function createUsersRouter({ usersService, clientIp }) {
  const router = Router();
  router.use(requireCapability('users.write'));

  router.get('/', (_req, res) => {
    res.json({ data: usersService.list() });
  });

  router.post('/', async (req, res) => {
    const input = bodyOf(createUserSchema, req);
    const user = await usersService.create({ input, auth: req.auth, ip: clientIp(req) });
    res.status(201).json({ data: user });
  });

  router.patch('/:id', (req, res) => {
    const input = bodyOf(patchUserSchema, req);
    const user = usersService.update({ id: idParam(req.params.id), input, auth: req.auth, ip: clientIp(req) });
    res.json({ data: user });
  });

  router.post('/:id/password', async (req, res) => {
    const input = bodyOf(resetPasswordSchema, req);
    await usersService.resetPassword({
      id: idParam(req.params.id),
      newPassword: input.new_password,
      auth: req.auth,
      ip: clientIp(req),
    });
    res.status(204).end();
  });

  return router;
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/settings.service.js').createSettingsService>} deps.settingsService
 */
export function createSettingsRouter({ settingsService, clientIp }) {
  const router = Router();

  router.get('/', requireCapability('settings.read'), (_req, res) => {
    const { grouped } = settingsService.grouped();
    res.json({ data: grouped });
  });

  router.patch('/', requireCapability('settings.write'), (req, res) => {
    const patch = bodyOf(settingsPatchSchema, req);
    if (Object.keys(patch).length === 0) {
      return res.status(422).json({
        error: { code: 'VALIDATION_FAILED', message: 'Nothing to update.', fields: { _: 'Send at least one setting.' } },
      });
    }
    const flat = settingsService.update({ patch, auth: req.auth, ip: clientIp(req) });
    return res.json({ data: flat });
  });

  return router;
}

/**
 * @param {object} deps
 * @param {import('node:sqlite').DatabaseSync} deps.db
 * @param {{list: Function}} deps.plansRepo
 */
export function createPlansRouter({ db, plansRepo }) {
  const router = Router();
  router.get('/', requireCapability('plans.read'), (req, res) => {
    const includeInactive = String(req.query.include_inactive ?? '') === 'true';
    res.json({
      data: plansRepo.list(db, { includeInactive }).map((plan) => ({
        id: plan.id,
        code: plan.code,
        name: plan.name,
        duration_months: plan.duration_months,
        duration_days: plan.duration_days,
        price_paise: plan.price_paise,
        is_active: plan.is_active === 1,
        sort_order: plan.sort_order,
      })),
    });
  });
  return router;
}

/**
 * Audit trail (owner only). Read-only by design: the table refuses updates and
 * deletes, and no route attempts them.
 *
 * @param {object} deps
 * @param {import('node:sqlite').DatabaseSync} deps.db
 * @param {{list: Function, historyFor: Function}} deps.auditService
 */
export function createAuditRouter({ db, auditService }) {
  const router = Router();
  router.use(requireCapability('audit.read'));

  router.get('/', (req, res) => {
    const query = queryOf(auditQuerySchema, req);
    const result = auditService.list(db, {
      entity: query.entity,
      entityId: query.entity_id,
      action: query.action,
      from: query.from,
      to: query.to,
      page: query.page,
      pageSize: query.page_size,
    });
    res.json({
      data: result.rows,
      meta: {
        page: result.page,
        page_size: result.pageSize,
        total: result.total,
        total_pages: Math.max(Math.ceil(result.total / result.pageSize), 1),
      },
    });
  });

  return router;
}
