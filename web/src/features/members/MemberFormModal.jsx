import { useEffect, useState } from 'react';
import { membersApi } from './api.js';
import { Button } from '../../components/ui/Button.jsx';
import { Field, Input, Select, Textarea } from '../../components/ui/Form.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { Alert } from '../../components/ui/Feedback.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { todayISO } from '../../lib/format.js';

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
 * Registration is the most frequent counter operation, so: the ID is pre-filled
 * with the next free number, the mobile keyboard is used on phones, nothing beyond
 * ID + name + mobile is required, and "Save and add another" keeps the dialog open
 * for a queue of new joiners.
 */
export function MemberFormModal({ open, mode = 'create', member = null, initialCode = '', onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [codeHint, setCodeHint] = useState(null);
  const [suggested, setSuggested] = useState(null);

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
  }, [open, mode, member, initialCode]);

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
      }

      const response = mode === 'edit' ? await membersApi.update(member.id, payload) : await membersApi.create(payload);
      const warnings = response.meta?.warnings ?? [];
      const saved = response.data;

      toast.success(
        mode === 'edit' ? 'Member updated' : `Member #${saved.member.member_code} registered`,
        mode === 'edit' ? `${saved.member.name} has been updated.` : `${saved.member.name} is now in the register.`,
      );
      if (warnings.length > 0) {
        toast.warning(
          'Possible duplicate mobile',
          warnings[0].message ?? 'Another member already uses this number.',
        );
      }

      onSaved?.(saved);

      if (addAnother && mode === 'create') {
        const next = await membersApi.nextCode().catch(() => null);
        setSuggested(next);
        setForm({ ...EMPTY, join_date: form.join_date, member_code: next?.suggested ?? '' });
        setFieldErrors({});
        setCodeHint(null);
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
      </form>
    </Modal>
  );
}
