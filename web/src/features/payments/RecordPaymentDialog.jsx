import { useEffect, useState } from 'react';
import { PAYMENT_METHODS, paymentsApi } from './api.js';
import { useToast } from '../../components/ui/Toast.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Field, Input, Select } from '../../components/ui/Form.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { Alert } from '../../components/ui/Feedback.jsx';
import { formatDate, formatINR } from '../../lib/format.js';

/**
 * Collect money against one membership period.
 *
 * The amount defaults to what is still owed, which is the common case; a smaller
 * amount records a part payment and the balance updates on the receipt.
 */
export function RecordPaymentDialog({ open, member, subscription, onClose, onPaid }) {
  const toast = useToast();
  const [amountRupees, setAmountRupees] = useState('');
  const [method, setMethod] = useState('cash');
  const [paidOn, setPaidOn] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const balancePaise = Number(subscription?.balance_paise ?? 0);

  useEffect(() => {
    if (!open) return;
    setAmountRupees(String(balancePaise / 100));
    setMethod('cash');
    setPaidOn(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
    setReference('');
    setError(null);
    setFieldErrors({});
  }, [open, balancePaise]);

  const rupeesToPaise = (value) => {
    const number = Number.parseFloat(String(value).replace(/[^\d.]/g, ''));
    return Number.isFinite(number) ? Math.round(number * 100) : 0;
  };

  const amountPaise = rupeesToPaise(amountRupees);

  const submit = async (event) => {
    event?.preventDefault?.();

    if (amountPaise <= 0) {
      setFieldErrors({ amount_paise: 'Enter an amount greater than zero.' });
      return;
    }

    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const response = await paymentsApi.record({
        member_id: member.id,
        subscription_id: subscription.id,
        amount_paise: amountPaise,
        method,
        paid_on: paidOn || undefined,
        reference: reference.trim() || null,
        client_ref: `pay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      });

      toast.success(
        'Payment recorded',
        `${formatINR(amountPaise)} · receipt ${response.data.receipt.receipt_no}`,
      );
      onPaid?.(response.data.receipt);
      onClose?.();
    } catch (apiError) {
      if (apiError.fields) setFieldErrors(apiError.fields);
      setError(apiError.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      dismissible={!saving}
      size="md"
      title="Collect payment"
      description={
        member && subscription
          ? `${member.name} · #${member.member_code} · ${subscription.plan_name} (${formatDate(subscription.start_date)} – ${formatDate(subscription.end_date)})`
          : 'Collect against a membership period.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving} icon="check" disabled={!subscription}>
            Record {amountPaise > 0 ? formatINR(amountPaise) : 'payment'}
          </Button>
        </>
      }
    >
      {!subscription ? (
        <Alert tone="attention" title="No membership to pay against">
          This member has no open period. Add a membership first.
        </Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && (
            <Alert tone="danger" title="Could not record the payment">
              {error}
            </Alert>
          )}

          <div className="grid grid-cols-2 gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 text-xs">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Period total</p>
              <p className="mt-0.5 font-bold text-zinc-200">{formatINR(subscription.total_paise)}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Balance due</p>
              <p className={`mt-0.5 font-black ${balancePaise > 0 ? 'text-orange-300' : 'text-lime-300'}`}>
                {formatINR(balancePaise)}
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount (₹)" htmlFor="pay-amount" error={fieldErrors.amount_paise} required>
              <Input
                id="pay-amount"
                inputMode="decimal"
                value={amountRupees}
                onChange={(event) => setAmountRupees(event.target.value)}
                error={Boolean(fieldErrors.amount_paise)}
                data-autofocus
              />
            </Field>

            <Field label="Method" htmlFor="pay-method">
              <Select id="pay-method" value={method} onChange={(event) => setMethod(event.target.value)}>
                {PAYMENT_METHODS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Paid on" htmlFor="pay-date" hint="Change only for a payment taken earlier.">
              <Input id="pay-date" type="date" value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />
            </Field>
            <Field label="Reference (optional)" htmlFor="pay-reference">
              <Input
                id="pay-reference"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder="UPI ref / book number"
              />
            </Field>
          </div>

          <p className="text-[11px] leading-relaxed text-zinc-500">
            Balance after this payment:{' '}
            <span className={balancePaise - amountPaise > 0 ? 'font-semibold text-orange-300' : 'font-semibold text-lime-300'}>
              {formatINR(Math.max(0, balancePaise - amountPaise))}
            </span>
            . A receipt is generated immediately.
          </p>
        </form>
      )}
    </Modal>
  );
}
