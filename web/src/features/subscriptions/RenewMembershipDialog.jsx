import { useEffect, useMemo, useState } from 'react';
import { subscriptionsApi } from './api.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Field, Input, Select } from '../../components/ui/Form.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { Alert, Skeleton } from '../../components/ui/Feedback.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { endDateFor } from '../../lib/dates.js';
import { daysRemainingLabel, formatDate, formatINR } from '../../lib/format.js';
import { PAYMENT_METHODS } from '../payments/api.js';

/**
 * Renew a membership (or give a member their first plan).
 *
 * Two inputs is the promise: pick the plan, confirm the amount. Everything else is
 * pre-filled from the server — start date, admission fee (only when it has never
 * been charged), and the amount due.
 */
export function RenewMembershipDialog({ open, memberId, onClose, onRenewed }) {
  const { user } = useAuth();
  const toast = useToast();

  const [defaults, setDefaults] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [planId, setPlanId] = useState(null);
  const [startDate, setStartDate] = useState('');
  const [discountRupees, setDiscountRupees] = useState('0');
  const [admissionRupees, setAdmissionRupees] = useState('0');
  const [amountRupees, setAmountRupees] = useState('');
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !memberId) return undefined;
    let active = true;

    setDefaults(null);
    setLoadError(null);
    setError(null);
    setFieldErrors({});

    subscriptionsApi
      .defaults(memberId)
      .then((data) => {
        if (!active) return;
        setDefaults(data);
        const initialPlan = data.suggested_plan_id ?? data.plans[0]?.id ?? null;
        setPlanId(initialPlan);
        setStartDate(data.suggested_start_date);
        setAdmissionRupees(String((data.admission_fee_paise ?? 0) / 100));
        setDiscountRupees('0');
        const plan = data.plans.find((item) => item.id === initialPlan) ?? data.plans[0];
        setAmountRupees(plan ? String(plan.price_paise / 100) : '');
        setMethod('cash');
        setReference('');
      })
      .catch((apiError) => {
        if (active) setLoadError(apiError);
      });

    return () => {
      active = false;
    };
  }, [open, memberId]);

  const isOwner = user?.role === 'owner';
  const plan = useMemo(() => defaults?.plans.find((item) => item.id === planId) ?? null, [defaults, planId]);

  const rupeesToPaise = (value) => {
    const number = Number.parseFloat(String(value).replace(/[^\d.]/g, ''));
    return Number.isFinite(number) ? Math.round(number * 100) : 0;
  };

  const pricePaise = plan?.price_paise ?? 0;
  const discountPaise = Math.max(0, Math.min(rupeesToPaise(discountRupees), pricePaise));
  const admissionPaise = Math.max(0, rupeesToPaise(admissionRupees));
  const totalPaise = Math.max(0, pricePaise - discountPaise + admissionPaise);

  const previewEnd = plan && startDate ? endDateFor(startDate, { months: plan.duration_months, days: plan.duration_days }) : null;

  const selectedPlan = (id) => {
    setPlanId(id);
    const next = defaults?.plans.find((item) => item.id === id);
    if (next) setAmountRupees(String((next.price_paise - discountPaise + admissionPaise) / 100));
  };

  const submit = async (event) => {
    event?.preventDefault?.();
    if (!plan) {
      setError('Choose a plan.');
      return;
    }

    const amountPaise = rupeesToPaise(amountRupees);
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      setFieldErrors({ payment: 'Enter the amount being paid now.' });
      return;
    }

    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const payload = {
        plan_id: plan.id,
        start_date: startDate,
        discount_paise: discountPaise,
        admission_fee_paise: admissionPaise,
        payment: {
          amount_paise: amountPaise,
          method,
          ...(reference.trim() ? { reference: reference.trim() } : {}),
          client_ref: `ren-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        },
      };

      const response = await subscriptionsApi.create(memberId, payload);
      const subscription = response.data.subscription;
      toast.success(
        response.meta?.replayed ? 'Already saved' : 'Membership saved',
        `${formatDate(subscription.start_date)} – ${formatDate(subscription.end_date)} · ${formatINR(subscription.total_paise)}`,
      );
      onRenewed?.(response.data.receipt);
      onClose?.();
    } catch (apiError) {
      if (apiError.fields) setFieldErrors(apiError.fields);
      setError(apiError.message);
    } finally {
      setSaving(false);
    }
  };

  const current = defaults?.current ?? null;

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      dismissible={!saving}
      size="lg"
      title={current ? 'Renew membership' : 'Add membership'}
      description={
        defaults
          ? `${defaults.member.name} · #${defaults.member.member_code}${
              current ? ` · currently valid to ${formatDate(current.end_date)}` : ' · no plan yet'
            }`
          : 'Loading this member…'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving} disabled={!defaults} icon="check">
            Save {totalPaise > 0 ? formatINR(totalPaise) : 'membership'}
          </Button>
        </>
      }
    >
      {loadError && (
        <Alert tone="danger" title="Could not load this member">
          {loadError.message}
        </Alert>
      )}

      {!defaults && !loadError && (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )}

      {defaults && (
        <form onSubmit={submit} className="space-y-4">
          {error && (
            <Alert tone="danger" title="Could not save">
              {error}
            </Alert>
          )}

          {current && current.balance_paise > 0 && (
            <Alert tone="attention" title="This member owes money on the current period">
              {formatINR(current.balance_paise)} outstanding. Adding a new period does not clear it.
            </Alert>
          )}

          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Plan</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {defaults.plans.map((item) => {
                const selected = item.id === planId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectedPlan(item.id)}
                    aria-pressed={selected}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border-lime-400 bg-lime-400/10 text-white'
                        : 'border-zinc-800 bg-zinc-950/40 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-bold">{item.name}</span>
                      <span className="block text-[11px] text-zinc-500">
                        {item.duration_months > 0 ? `${item.duration_months} month${item.duration_months === 1 ? '' : 's'}` : ''}
                        {item.duration_days > 0 ? ` ${item.duration_days} days` : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-black text-lime-300">{formatINR(item.price_paise)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Start date"
              htmlFor="renew-start"
              hint={
                defaults.date_rule === 'day_after_expiry'
                  ? 'Defaults to the day after the current expiry.'
                  : 'Membership has lapsed — starts today unless you change it.'
              }
            >
              <Input
                id="renew-start"
                type="date"
                value={startDate}
                min={defaults.member.join_date}
                onChange={(event) => setStartDate(event.target.value)}
              />
            </Field>

            <Field label="New expiry" htmlFor="renew-end" hint="Calculated on the server when you save.">
              <div
                id="renew-end"
                className="flex h-10 items-center rounded-xl border border-zinc-800 bg-zinc-950/60 px-3.5 text-sm font-semibold text-lime-300"
              >
                {previewEnd ? formatDate(previewEnd) : '—'}
                {previewEnd && <span className="ml-2 text-[11px] font-normal text-zinc-500">(preview)</span>}
              </div>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {!defaults.admission_already_charged && (
              <Field label="Admission fee (₹)" htmlFor="renew-admission" hint="Set 0 to waive it.">
                <Input
                  id="renew-admission"
                  inputMode="decimal"
                  value={admissionRupees}
                  onChange={(event) => setAdmissionRupees(event.target.value)}
                />
              </Field>
            )}

            {isOwner && (
              <Field label="Discount (₹)" htmlFor="renew-discount" hint="Owner only, recorded on the receipt.">
                <Input
                  id="renew-discount"
                  inputMode="decimal"
                  value={discountRupees}
                  onChange={(event) => setDiscountRupees(event.target.value)}
                />
              </Field>
            )}

            <Field label="Amount collected now (₹)" htmlFor="renew-amount" error={fieldErrors.payment} hint="Full or part.">
              <Input
                id="renew-amount"
                inputMode="decimal"
                value={amountRupees}
                onChange={(event) => setAmountRupees(event.target.value)}
                error={Boolean(fieldErrors.payment)}
              />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Payment method" htmlFor="renew-method">
              <Select id="renew-method" value={method} onChange={(event) => setMethod(event.target.value)}>
                {PAYMENT_METHODS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Reference (optional)" htmlFor="renew-reference" hint="UPI reference or receipt book number.">
              <Input
                id="renew-reference"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder="Optional"
              />
            </Field>
          </div>

          {/* Live totals, so the counter never has to do arithmetic. */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <dl className="space-y-1 text-xs">
              <div className="flex justify-between">
                <dt className="text-zinc-500">Plan</dt>
                <dd className="font-semibold text-zinc-200">{formatINR(pricePaise)}</dd>
              </div>
              {admissionPaise > 0 && (
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Admission fee</dt>
                  <dd className="font-semibold text-zinc-200">{formatINR(admissionPaise)}</dd>
                </div>
              )}
              {discountPaise > 0 && (
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Discount</dt>
                  <dd className="font-semibold text-orange-300">−{formatINR(discountPaise)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t border-zinc-800 pt-1.5">
                <dt className="font-bold text-zinc-300">Period total</dt>
                <dd className="font-black text-white">{formatINR(totalPaise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-zinc-500">Collecting now</dt>
                <dd className="font-semibold text-lime-300">{formatINR(rupeesToPaise(amountRupees))}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-zinc-500">Remaining after this</dt>
                <dd
                  className={`font-semibold ${
                    totalPaise - rupeesToPaise(amountRupees) > 0 ? 'text-orange-300' : 'text-lime-300'
                  }`}
                >
                  {formatINR(Math.max(0, totalPaise - rupeesToPaise(amountRupees)))}
                </dd>
              </div>
            </dl>
          </div>

          {current && (
            <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-zinc-500">
              <Icon name="info" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              The previous period stays on record and keeps its own payment.
              {current.end_date ? ` It ran to ${formatDate(current.end_date)}.` : ''}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}
