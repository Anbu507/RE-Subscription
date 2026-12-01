import { useEffect, useMemo, useState } from 'react';
import { membersApi } from './api.js';
import { api } from '../../lib/api.js';
import { Button } from '../../components/ui/Button.jsx';
import { Field, Input, Select, Textarea } from '../../components/ui/Form.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { Alert } from '../../components/ui/Feedback.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { todayISO } from '../../lib/format.js';
import { PAYMENT_METHODS } from '../payments/api.js';
import { formatINR } from '../../lib/format.js';
import { endDateFor } from '../../lib/dates.js';
import { formatDate } from '../../lib/format.js';

const EMPTY = {
  member_code: '',
  name: '',
  mobile: '',
  alt_mobile: '',
  gender: '',
  dob: '',
  join_date: '',
  address: '',
  notes: '',
};

/**
 * Register / edit a member.
 *
 * Registration is the most frequent counter operation and, in a gym, it almost
 * always involves money: the first membership and the ₹500 admission fee. So the
 * dialog can take both — in one atomic request, so a failed payment cannot leave a
 * member with no plan behind it.
 */
export function MemberFormModal({ open, mode = 'create', member = null, initialCode = '', onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [codeHint, setCodeHint] = useState(null);
  const [suggested, setSuggested] = useState(null);

  // Membership section (create only).
  const [withMembership, setWithMembership] = useState(true);
  const [plans, setPlans] = useState([]);
  const [planId, setPlanId] = useState(null);
  const [admissionRupees, setAdmissionRupees] = useState('500');
  const [admissionChargedDefault, setAdmissionChargedDefault] = useState(500);
  const [collectRupees, setCollectRupees] = useState('');
  const [method, setMethod] = useState('cash');

  useEffect(() => {
    if (!open) return;

    setFieldErrors({});
    setFormError(null);
    setCodeHint(null);

    if (mode === 'edit' && member) {
      setForm({
        member_code: member.member_code ?? '',
        name: member.name ?? '',
        mobile: member.mobile ?? '',
        alt_mobile: member.alt_mobile ?? '',
        gender: member.gender ?? '',
        dob: member.dob ?? '',
        join_date: member.join_date ?? '',
        address: member.address ?? '',
        notes: member.notes ?? '',
      });
      return;
    }

    setForm({ ...EMPTY, join_date: todayISO(), member_code: initialCode });
    membersApi
      .nextCode()
      .then((result) => setSuggested(result))
      .catch(() => setSuggested(null));

    // Plans and the configured admission fee, for the membership section.
    setWithMembership(true);
    Promise.all([api.get('/plans'), api.get('/settings')])
      .then(([plansResponse, settingsResponse]) => {
        const list = plansResponse.data ?? [];
        setPlans(list);
        const fee = Number(settingsResponse.data?.billing?.admission_fee_paise ?? 50000);
        setAdmissionChargedDefault(fee);
        setAdmissionRupees(String(fee / 100));
        const first = list[0] ?? null;
        setPlanId(first?.id ?? null);
        setCollectRupees(String(((first?.price_paise ?? 0) + fee) / 100));
      })
      .catch(() => {
        setPlans([]);
      });
  }, [open, mode, member, initialCode]);

  const rupeesToPaise = (value) => {
    const number = Number.parseFloat(String(value).replace(/[^\d.]/g, ''));
    return Number.isFinite(number) ? Math.round(number * 100) : 0;
  };

  const selectedPlan = useMemo(() => plans.find((plan) => plan.id === planId) ?? null, [plans, planId]);

  /** Keep "collect now" in step with the plan and admission fee unless edited by hand. */
  const expectedTotal = (selectedPlan?.price_paise ?? 0) + rupeesToPaise(admissionRupees);
  const collectPaise = rupeesToPaise(collectRupees);

  const set = (key) => (event) => {
    const value = event.target.value;
    setForm((current) => ({ ...current, [key]: value }));
    if (fieldErrors[key]) setFieldErrors((current) => ({ ...current, [key]: undefined }));
  };

  const checkCodeAvailability = async () => {
    const code = form.member_code.trim();
    if (!code || mode === 'edit') return;
    try {
      const result = await membersApi.checkCode(code);
      setCodeHint(result.available ? null : { tone: 'error', text: `Already used by ${result.existing?.name ?? 'another member'}.` });
    } catch {
      setCodeHint(null);
    }
  };

  const validate = () => {
    /** @type {Record<string,string>} */
    const errors = {};
    if (!form.member_code.trim()) errors.member_code = 'Member ID is required.';
    else if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(form.member_code.trim())) {
      errors.member_code = 'Use letters, digits, hyphen or underscore (no spaces).';
    }
    if (!form.name.trim()) errors.name = 'Name is required.';
    if (!form.mobile.trim()) errors.mobile = 'Mobile number is required for receipts.';
    else if (!/^[0-9]{10}$/.test(form.mobile.trim())) errors.mobile = 'Enter a 10-digit mobile number.';
    if (form.alt_mobile && !/^[0-9]{10}$/.test(form.alt_mobile.trim())) {
      errors.alt_mobile = 'Enter a 10-digit mobile number, or leave it blank.';
    }
    return errors;
  };

  const submit = async ({ addAnother = false } = {}) => {
    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setFormError('Check the highlighted fields and try again.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      // Identity fields are immutable on the server: sending them would be rejected
      // as IMMUTABLE_FIELD, so the edit payload deliberately omits them.
      const payload = {
        name: form.name.trim(),
        mobile: form.mobile.trim(),
        alt_mobile: form.alt_mobile.trim() || null,
        gender: form.gender || null,
        dob: form.dob || null,
        address: form.address.trim() || null,
        notes: form.notes.trim() || null,
      };

      if (mode !== 'edit') {
        payload.member_code = form.member_code.trim();
        payload.join_date = form.join_date || undefined;

        // The first membership and its payment travel with the registration, so the
        // server commits both or neither.
        if (withMembership && selectedPlan) {
          const admissionPaise = Math.max(0, rupeesToPaise(admissionRupees));
          payload.subscription = {
            plan_id: selectedPlan.id,
            start_date: form.join_date || undefined,
            admission_fee_paise: admissionPaise,
            ...(collectPaise > 0
              ? {
                  payment: {
                    amount_paise: collectPaise,
                    method,
                    client_ref: `reg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
                  },
                }
              : {}),
          };
        }
      }

      const response = mode === 'edit' ? await membersApi.update(member.id, payload) : await membersApi.create(payload);
      const warnings = response.meta?.warnings ?? [];
      const saved = response.data;

      toast.success(
        mode === 'edit' ? 'Member updated' : `Member #${saved.member.member_code} registered`,
        mode === 'edit'
          ? `${saved.member.name} has been updated.`
          : response.membership
            ? `${saved.member.name} · membership to ${formatDate(response.membership.subscription.end_date)}`
            : `${saved.member.name} is now in the register.`,
      );
      if (warnings.length > 0) {
        toast.warning(
          'Possible duplicate mobile',
          warnings[0].message ?? 'Another member already uses this number.',
        );
      }

      onSaved?.(response);

      if (addAnother && mode === 'create') {
        const next = await membersApi.nextCode().catch(() => null);
        setSuggested(next);
        setForm({ ...EMPTY, join_date: form.join_date, member_code: next?.suggested ?? '' });
        setFieldErrors({});
        setCodeHint(null);
        setCollectRupees(String((Number(selectedPlan?.price_paise ?? 0) + rupeesToPaise(admissionRupees)) / 100));
      } else {
        onClose?.();
      }
    } catch (error) {
      if (error.fields) setFieldErrors(error.fields);
      if (error.code === 'MEMBER_CODE_TAKEN') {
        setFieldErrors((current) => ({ ...current, member_code: 'That Member ID is already in use.' }));
      }
      setFormError(error.message);
    } finally {
      setSaving(false);
    }
  };

  const isEdit = mode === 'edit';

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      dismissible={!saving}
      size="lg"
      title={isEdit ? `Edit member #${member?.member_code ?? ''}` : 'Register a new member'}
      description={
        isEdit
          ? 'Identity fields cannot be changed — the Member ID is how everyone at the counter knows this member.'
          : 'Only Member ID, name and mobile are required. Everything else can be added later.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          {!isEdit && (
            <Button variant="secondary" onClick={() => submit({ addAnother: true })} disabled={saving}>
              Save & add another
            </Button>
          )}
          <Button onClick={() => submit()} loading={saving} icon="check">
            {isEdit ? 'Save changes' : 'Save member'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        noValidate
      >
        {formError && <Alert tone="danger" title="Could not save">{formError}</Alert>}

        <div className="space-y-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Identity</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Member ID"
              htmlFor="member-code"
              required
              error={fieldErrors.member_code || codeHint?.text}
              hint={
                !isEdit && suggested?.suggested && !form.member_code
                  ? `Next free number: ${suggested.suggested}`
                  : undefined
              }
            >
              <Input
                id="member-code"
                value={form.member_code}
                onChange={set('member_code')}
                onBlur={checkCodeAvailability}
                placeholder="e.g. 7637"
                disabled={isEdit}
                error={Boolean(fieldErrors.member_code || codeHint)}
                data-autofocus
                inputMode="text"
                autoComplete="off"
              />
            </Field>

            <Field label="Full name" htmlFor="member-name" required error={fieldErrors.name}>
              <Input
                id="member-name"
                value={form.name}
                onChange={set('name')}
                placeholder="e.g. Seralathan A"
                error={Boolean(fieldErrors.name)}
                autoComplete="off"
              />
            </Field>
          </div>

          {!isEdit && suggested?.suggested && form.member_code !== suggested.suggested && (
            <button
              type="button"
              onClick={() => {
                setForm((current) => ({ ...current, member_code: suggested.suggested }));
                setCodeHint(null);
              }}
              className="text-[11px] font-semibold text-lime-300 hover:text-lime-200"
            >
              Use suggested ID #{suggested.suggested}
            </button>
          )}
        </div>

        <div className="space-y-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Contact</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Mobile number"
              htmlFor="member-mobile"
              required
              error={fieldErrors.mobile}
              hint="Used for the WhatsApp receipt in Phase 4."
            >
              <Input
                id="member-mobile"
                value={form.mobile}
                onChange={set('mobile')}
                placeholder="10-digit number"
                inputMode="numeric"
                maxLength={10}
                error={Boolean(fieldErrors.mobile)}
                autoComplete="off"
              />
            </Field>

            <Field label="Alternate number" htmlFor="member-alt-mobile" error={fieldErrors.alt_mobile}>
              <Input
                id="member-alt-mobile"
                value={form.alt_mobile}
                onChange={set('alt_mobile')}
                placeholder="Optional"
                inputMode="numeric"
                maxLength={10}
                error={Boolean(fieldErrors.alt_mobile)}
                autoComplete="off"
              />
            </Field>
          </div>
        </div>

        <div className="space-y-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Membership details</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Join date" htmlFor="member-join-date" hint="Defaults to today.">
              <Input id="member-join-date" type="date" value={form.join_date} onChange={set('join_date')} />
            </Field>

            <Field label="Gender" htmlFor="member-gender">
              <Select id="member-gender" value={form.gender} onChange={set('gender')}>
                <option value="">Not specified</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </Select>
            </Field>

            <Field label="Date of birth" htmlFor="member-dob">
              <Input id="member-dob" type="date" value={form.dob} onChange={set('dob')} />
            </Field>
          </div>
        </div>

        <div className="space-y-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Notes</p>
          <Field label="Address" htmlFor="member-address">
            <Textarea id="member-address" rows={2} value={form.address} onChange={set('address')} placeholder="Optional" />
          </Field>
          <Field label="Remarks" htmlFor="member-notes">
            <Textarea
              id="member-notes"
              rows={2}
              value={form.notes}
              onChange={set('notes')}
              placeholder="Anything the counter should know — medical notes, referrals, locker number…"
            />
          </Field>
        </div>

        {/* First membership + money, in the same request as the member. */}
        {mode === 'create' && (
          <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/40 p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-lime-400">Membership &amp; payment</p>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  {plans.length > 0
                    ? 'Optional — register the member now and add a plan later.'
                    : 'No plans available; you can add a membership from the profile.'}
                </p>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-zinc-300">
                <input
                  type="checkbox"
                  checked={withMembership}
                  onChange={(event) => setWithMembership(event.target.checked)}
                  className="h-4 w-4 rounded border-zinc-600 bg-zinc-900 accent-lime-400"
                />
                Add now
              </label>
            </div>

            {withMembership && plans.length > 0 && (
              <>
                <div className="grid gap-2 sm:grid-cols-2">
                  {plans.map((plan) => {
                    const selected = plan.id === planId;
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => {
                          setPlanId(plan.id);
                          setCollectRupees(String((plan.price_paise + rupeesToPaise(admissionRupees)) / 100));
                        }}
                        aria-pressed={selected}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left ${
                          selected
                            ? 'border-lime-400 bg-lime-400/10 text-white'
                            : 'border-zinc-800 bg-zinc-950/40 text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <span className="text-xs font-bold">{plan.name}</span>
                        <span className="text-xs font-black text-lime-300">{formatINR(plan.price_paise)}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Admission fee (₹)" htmlFor="member-admission" hint="Set 0 to waive.">
                    <Input
                      id="member-admission"
                      inputMode="decimal"
                      value={admissionRupees}
                      onChange={(event) => {
                        setAdmissionRupees(event.target.value);
                        setCollectRupees(
                          String(((selectedPlan?.price_paise ?? 0) + rupeesToPaise(event.target.value)) / 100),
                        );
                      }}
                    />
                  </Field>
                  <Field label="Collect now (₹)" htmlFor="member-collect" hint={`Period total ${formatINR(expectedTotal)}`}>
                    <Input
                      id="member-collect"
                      inputMode="decimal"
                      value={collectRupees}
                      onChange={(event) => setCollectRupees(event.target.value)}
                    />
                  </Field>
                  <Field label="Method" htmlFor="member-method">
                    <Select id="member-method" value={method} onChange={(event) => setMethod(event.target.value)}>
                      {PAYMENT_METHODS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>

                <p className="text-[11px] text-zinc-500">
                  Expiry preview:{' '}
                  <span className="font-semibold text-lime-300">
                    {selectedPlan && form.join_date
                      ? formatDate(
                          endDateFor(form.join_date, {
                            months: selectedPlan.duration_months,
                            days: selectedPlan.duration_days,
                          }),
                        )
                      : '—'}
                  </span>
                  {collectPaise > 0 && (
                    <>
                      {' '}· balance after payment{' '}
                      <span className={expectedTotal - collectPaise > 0 ? 'text-orange-300' : 'text-lime-300'}>
                        {formatINR(Math.max(0, expectedTotal - collectPaise))}
                      </span>
                    </>
                  )}
                </p>
              </>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}
