/**
 * Member routes. Reads are open to any authenticated user; archiving is
 * owner-only; every write is capability-checked on the server.
 */
import { Router } from 'express';
import { z } from 'zod';
import {
  bodyOf,
  createSubscriptionSchema,
  idParam,
  isoDate,
  memberCode,
  mobileNumber,
  pageNumber,
  pageSize,
  queryOf,
} from '../lib/validation.js';
import { requireAuth, requireCapability } from '../middleware/auth.js';

const createMemberSchema = z
  .object({
    member_code: memberCode,
    name: z.string().trim().min(1, 'Name is required.').max(80, 'Name is too long.'),
    mobile: mobileNumber,
    alt_mobile: mobileNumber.optional().nullable(),
    gender: z.enum(['male', 'female', 'other']).optional().nullable(),
    dob: isoDate.optional().nullable(),
    address: z.string().trim().max(300).optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
    join_date: isoDate.optional(),
    strict_duplicate_check: z.boolean().optional(),
    /** Optional first membership: registration and first payment are one operation. */
    subscription: createSubscriptionSchema.optional(),
  })
  .strict();

const patchMemberSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required.').max(80).optional(),
    mobile: mobileNumber.optional(),
    alt_mobile: mobileNumber.optional().nullable(),
    gender: z.enum(['male', 'female', 'other']).optional().nullable(),
    dob: isoDate.optional().nullable(),
    address: z.string().trim().max(300).optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
    // Identity is immutable; accepted here only so the service can return a
    // precise IMMUTABLE_FIELD error instead of a generic validation failure.
    member_code: z.unknown().optional(),
    join_date: z.unknown().optional(),
  })
  .strict();

const listMembersQuery = z
  .object({
    q: z.string().trim().max(80).optional(),
    status: z.enum(['active', 'archived', 'all']).default('active'),
    expiry: z.enum(['any', 'active', 'expiring', 'expired', 'no_plan', 'cancelled']).default('any'),
    sort: z.enum(['code', 'name', 'joined', 'expiry']).default('code'),
    dues: z.enum(['true', 'false']).optional(),
    page: pageNumber,
    page_size: pageSize,
  })
  .strict();

const archiveSchema = z
  .object({ reason: z.string().trim().min(3, 'Give a short reason.').max(200) })
  .strict();

const codeQuery = z.object({ code: z.string().trim().min(1).max(20) }).strict();

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/members.service.js').createMembersService>} deps.membersService
 * @param {(req: import('express').Request) => string|null} deps.clientIp
 */
export function createMembersRouter({ membersService, subscriptionsService, clientIp }) {
  const router = Router();

  router.get('/', requireCapability('members.read'), (req, res) => {
    const query = queryOf(listMembersQuery, req);
    const result = membersService.list(query);
    res.json({ data: result.data, meta: result.meta });
  });

  router.get('/next-code', requireCapability('members.read'), (_req, res) => {
    res.json({ data: membersService.nextCode() });
  });

  router.get('/check-code', requireCapability('members.read'), (req, res) => {
    const query = queryOf(codeQuery, req);
    res.json({ data: membersService.checkCode(query.code) });
  });

  router.post('/', requireCapability('members.write'), (req, res) => {
    const input = bodyOf(createMemberSchema, req);
    const { member, warnings, subscription, payment, receipt } = membersService.create({
      input,
      auth: req.auth,
      ip: clientIp(req),
    });
    res.status(201).json({
      data: member,
      ...(subscription
        ? { membership: { subscription, payment, receipt } }
        : {}),
      ...(warnings.length > 0 ? { meta: { warnings } } : {}),
    });
  });

  router.get('/:id', requireCapability('members.read'), (req, res) => {
    res.json({ data: membersService.get(idParam(req.params.id)) });
  });

  /** Assign a membership, or renew the current one, with the payment in one call. */
  router.post('/:id/subscriptions', requireCapability('subscriptions.write'), (req, res) => {
    const input = bodyOf(createSubscriptionSchema, req);
    const result = subscriptionsService.create({
      memberId: idParam(req.params.id),
      input,
      auth: req.auth,
      ip: clientIp(req),
    });
    res.status(result.replayed ? 200 : 201).json({
      data: {
        subscription: result.subscription,
        payment: result.payment,
        receipt: result.receipt,
      },
      ...(result.replayed ? { meta: { replayed: true } } : {}),
    });
  });

  router.get('/:id/subscriptions', requireCapability('members.read'), (req, res) => {
    res.json({ data: subscriptionsService.listForMember(idParam(req.params.id)) });
  });

  /** Everything the renewal dialog needs: suggested dates, dues, plans, fee state. */
  router.get('/:id/renewal-defaults', requireCapability('subscriptions.write'), (req, res) => {
    res.json({ data: subscriptionsService.renewalDefaults(idParam(req.params.id)) });
  });

  router.patch('/:id', requireCapability('members.write'), (req, res) => {
    const input = bodyOf(patchMemberSchema, req);
    const { member, warnings } = membersService.update({
      id: idParam(req.params.id),
      input,
      auth: req.auth,
      ip: clientIp(req),
    });
    res.json({
      data: member,
      ...(warnings.length > 0 ? { meta: { warnings } } : {}),
    });
  });

  router.post('/:id/archive', requireCapability('members.archive'), (req, res) => {
    const input = bodyOf(archiveSchema, req);
    const { member } = membersService.archive({
      id: idParam(req.params.id),
      reason: input.reason,
      auth: req.auth,
      ip: clientIp(req),
    });
    res.json({ data: member });
  });

  router.post('/:id/restore', requireCapability('members.archive'), (req, res) => {
    const { member } = membersService.restore({
      id: idParam(req.params.id),
      auth: req.auth,
      ip: clientIp(req),
    });
    res.json({ data: member });
  });

  return router;
}

/**
 * Gate lookup is separate: it is the counter's hottest path and must not be
 * confused with the directory's heavier filters.
 */
export function createGateRouter({ membersService }) {
  const router = Router();
  const lookupQuery = z.object({ q: z.string().trim().min(1).max(80), limit: z.coerce.number().int().min(1).max(20).default(6) }).strict();

  router.get('/lookup', requireAuth, (req, res) => {
    const query = queryOf(lookupQuery, req);
    res.json({ data: membersService.lookup(query.q, query.limit) });
  });

  return router;
}
