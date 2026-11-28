import { useState } from 'react';
import { membersApi } from './api.js';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog } from '../../components/ui/Modal.jsx';
import { Field, Textarea } from '../../components/ui/Form.jsx';
import { Alert } from '../../components/ui/Feedback.jsx';
import { useToast } from '../../components/ui/Toast.jsx';

/** Archiving always asks why — the reason is what makes the record useful later. */
export function ArchiveMemberDialog({ open, member, onClose, onArchived }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const close = () => {
    setReason('');
    setError(null);
    onClose?.();
  };

  const confirm = async () => {
    if (reason.trim().length < 3) {
      setError('Give a short reason (at least 3 characters).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await membersApi.archive(member.id, reason.trim());
      toast.success('Member archived', `${response.data.member.name} was archived and kept in history.`);
      onArchived?.(response.data);
      setReason('');
      onClose?.();
    } catch (apiError) {
      setError(apiError.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ConfirmDialog
      open={open}
      onClose={saving ? undefined : close}
      onConfirm={confirm}
      loading={saving}
      title={`Archive ${member?.name ?? 'this member'}?`}
      description="The record stays in history and in reports. Nothing is deleted."
      confirmLabel="Archive member"
    >
      <div className="space-y-3">
        <Alert tone="info" title="What archiving does">
          <p>
            The member disappears from the register and the gate, but their record, join date and notes are kept.
            You can restore them at any time.
          </p>
        </Alert>
        <Field label="Reason" htmlFor="archive-reason" required error={error}>
          <Textarea
            id="archive-reason"
            rows={2}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. shifted to Chennai / stopped coming / duplicate entry"
            data-autofocus
          />
        </Field>
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={close} disabled={saving}>
            Keep member
          </Button>
        </div>
      </div>
    </ConfirmDialog>
  );
}
