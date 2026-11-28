import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { membersApi } from './api.js';
import { MemberFormModal } from './MemberFormModal.jsx';
import { ArchiveMemberDialog } from './ArchiveMemberDialog.jsx';
import { useAsync } from '../../hooks/useAsync.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Surface.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { PhaseBadge, StatusBadge } from '../../components/ui/Badges.jsx';
import { daysRemainingLabel, formatDate, formatDateTime, formatINR, initials, statusMeta } from '../../lib/format.js';

function DetailRow({ label, value, mono = false }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-zinc-800/60 py-2 last:border-0">
      <dt className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{label}</dt>
      <dd className={`text-sm ${mono ? 'font-mono' : ''} ${value ? 'text-zinc-200' : 'text-zinc-600'}`}>
        {value || '—'}
      </dd>
    </div>
  );
}

/** Full member profile: identity, contact, record metadata and (later) history. */
export function MemberProfilePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const { data: view, status, error, reload } = useAsync((signal) => membersApi.get(id), [id]);

  if (status === 'loading') {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-64 lg:col-span-2" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (status === 'error') {
    if (error.status === 404) {
      return (
        <Card>
          <EmptyState
            icon="users"
            title="Member not found"
            description="This record may have been removed, or the link is wrong."
            action={
              <ButtonLink to="/members" variant="secondary" icon="chevronLeft">
                Back to members
              </ButtonLink>
            }
          />
        </Card>
      );
    }
    return (
      <Card>
        <ErrorState error={error} onRetry={reload} />
      </Card>
    );
  }

  const { member, subscription, flags } = view;
  const meta = statusMeta(view.status);

  const handleRestore = async () => {
    try {
      await membersApi.restore(member.id);
      toast.success('Member restored', `${member.name} is active in the register again.`);
      reload();
    } catch (apiError) {
      toast.error('Could not restore member', apiError.message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Link to="/members" className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-400 hover:text-lime-300">
          <Icon name="chevronLeft" className="h-3.5 w-3.5" />
          All members
        </Link>
        <div className="flex flex-wrap gap-2">
          {can('members.write') && (
            <Button variant="secondary" size="sm" icon="edit" onClick={() => setEditing(true)}>
              Edit
            </Button>
          )}
          {can('members.archive') &&
            (flags?.archived ? (
              <Button variant="secondary" size="sm" icon="restore" onClick={handleRestore}>
                Restore
              </Button>
            ) : (
              <Button variant="danger" size="sm" icon="archive" onClick={() => setArchiving(true)}>
                Archive
              </Button>
            ))}
        </div>
      </div>

      {/* Identity band */}
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-zinc-800 text-lg font-black text-lime-300">
              {initials(member.name)}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-xl font-black tracking-tight text-white sm:text-2xl">{member.name}</h2>
              <p className="mt-0.5 font-mono text-sm text-lime-300">#{member.member_code}</p>
              <p className="mt-1 text-xs text-zinc-500">
                Joined {formatDate(member.join_date)} · {member.mobile ?? 'no mobile on record'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
            {flags?.archived && <StatusBadge tone="neutral">Archived</StatusBadge>}
            {flags?.has_dues && <StatusBadge tone="attention">Dues {formatINR(view.outstanding_paise)}</StatusBadge>}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Membership */}
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader
              title="Membership"
              description="Current subscription and validity."
              icon={<Icon name="shield" className="h-4 w-4" />}
              actions={subscription ? null : <PhaseBadge phase={4} />}
            />
            {subscription ? (
              <CardBody>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Plan</p>
                    <p className="mt-1 text-sm font-bold text-white">{subscription.plan_name}</p>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Started</p>
                    <p className="mt-1 text-sm font-semibold text-zinc-200">{formatDate(subscription.start_date)}</p>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Valid until</p>
                    <p className="mt-1 text-sm font-semibold text-zinc-200">{formatDate(subscription.end_date)}</p>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Remaining</p>
                    <p className="mt-1 text-sm font-semibold text-zinc-200">{daysRemainingLabel(view.days_remaining)}</p>
                  </div>
                </div>
              </CardBody>
            ) : (
              <EmptyState
                icon="shield"
                title="No active subscription"
                description="Membership plans, expiry dates and renewals are built in Phase 4. This member is registered but has no plan yet."
              />
            )}
          </Card>

          <Card>
            <CardHeader
              title="Subscription & payment history"
              description="Every previous period and payment, kept forever."
              icon={<Icon name="clock" className="h-4 w-4" />}
              actions={<PhaseBadge phase={4} />}
            />
            <EmptyState
              icon="reports"
              title="History arrives with subscriptions"
              description="Once renewals and payments are recorded, this member's full history — with receipts — will appear here. Nothing is deleted, so the record only grows."
            />
          </Card>
        </div>

        {/* Sidebar detail */}
        <div className="space-y-4">
          <Card>
            <CardHeader title="Contact" icon={<Icon name="phone" className="h-4 w-4" />} />
            <CardBody className="py-2">
              <dl>
                <DetailRow label="Mobile" value={member.mobile} mono />
                <DetailRow label="Alternate" value={member.alt_mobile} mono />
                <DetailRow label="Address" value={member.address} />
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Record" icon={<Icon name="info" className="h-4 w-4" />} />
            <CardBody className="py-2">
              <dl>
                <DetailRow label="Member ID" value={member.member_code} mono />
                <DetailRow label="Joined" value={formatDate(member.join_date)} />
                <DetailRow label="Date of birth" value={member.dob ? formatDate(member.dob) : null} />
                <DetailRow
                  label="Gender"
                  value={member.gender ? member.gender.charAt(0).toUpperCase() + member.gender.slice(1) : null}
                />
                <DetailRow label="Record created" value={formatDateTime(member.created_at)} />
                <DetailRow label="Last updated" value={formatDateTime(member.updated_at)} />
                {flags?.archived && <DetailRow label="Archived" value={formatDateTime(member.archived_at)} />}
                {flags?.archived && <DetailRow label="Reason" value={member.archive_reason} />}
              </dl>
            </CardBody>
          </Card>

          {member.notes && (
            <Card>
              <CardHeader title="Remarks" icon={<Icon name="edit" className="h-4 w-4" />} />
              <CardBody>
                <p className="whitespace-pre-line text-sm leading-relaxed text-zinc-300">{member.notes}</p>
              </CardBody>
            </Card>
          )}
        </div>
      </div>

      <MemberFormModal
        open={editing}
        mode="edit"
        member={member}
        onClose={() => setEditing(false)}
        onSaved={() => reload()}
      />

      <ArchiveMemberDialog
        open={archiving}
        member={member}
        onClose={() => setArchiving(false)}
        onArchived={() => navigate('/members')}
      />
    </div>
  );
}
