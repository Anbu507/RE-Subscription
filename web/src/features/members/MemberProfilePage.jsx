import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { membersApi } from './api.js';
import { MemberFormModal } from './MemberFormModal.jsx';
import { ArchiveMemberDialog } from './ArchiveMemberDialog.jsx';
import { RenewMembershipDialog } from '../subscriptions/RenewMembershipDialog.jsx';
import { RecordPaymentDialog } from '../payments/RecordPaymentDialog.jsx';
import { METHOD_LABEL, paymentsApi } from '../payments/api.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Surface.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { Chip, StatusBadge } from '../../components/ui/Badges.jsx';
import { ReceiptDialog } from '../../components/ui/ReceiptDialog.jsx';
import { daysRemainingLabel, formatDate, formatDateTime, formatINR, initials, statusMeta } from '../../lib/format.js';

const PERIOD_TONE = {
  active: 'positive',
  scheduled: 'info',
  expired: 'danger',
  cancelled: 'neutral',
};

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

/** Full member profile: identity, membership history, money and record metadata. */
export function MemberProfilePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const toast = useToast();

  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [renewOpen, setRenewOpen] = useState(false);
  const [payTarget, setPayTarget] = useState(null);
  const [receipt, setReceipt] = useState(null);

  const { data: view, status, error, reload } = useAsync((signal) => membersApi.get(id), [id]);

  if (status === 'loading') {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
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

  const { member, subscription, flags, summary } = view;
  const meta = statusMeta(view.status);
  const memberships = view.subscriptions ?? [];
  const payments = view.payments ?? [];
  const currentBalance = Number(subscription?.balance_paise ?? 0);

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
      <div className="flex flex-wrap items-center justify-between gap-3">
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
          {can('payments.write') && subscription && currentBalance > 0 && (
            <Button size="sm" icon="payments" onClick={() => setPayTarget(subscription)}>
              Collect {formatINR(currentBalance)}
            </Button>
          )}
          {can('subscriptions.write') && !flags?.archived && (
            <Button size="sm" icon="renewals" onClick={() => setRenewOpen(true)}>
              {subscription ? 'Renew' : 'Add membership'}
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
            {flags?.has_dues && <Chip tone="attention">Dues {formatINR(view.outstanding_paise)}</Chip>}
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2.5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Billed</p>
          <p className="mt-1 text-lg font-black text-white">{formatINR(summary?.billed_paise ?? 0)}</p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2.5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Paid</p>
          <p className="mt-1 text-lg font-black text-lime-300">{formatINR(summary?.lifetime_paid_paise ?? 0)}</p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2.5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Outstanding</p>
          <p className={`mt-1 text-lg font-black ${(summary?.outstanding_paise ?? 0) > 0 ? 'text-orange-300' : 'text-zinc-300'}`}>
            {formatINR(summary?.outstanding_paise ?? 0)}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2.5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Periods</p>
          <p className="mt-1 text-lg font-black text-white">{summary?.subscription_count ?? 0}</p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader
              title="Current membership"
              description="Validity is derived from the subscription dates, never stored."
              icon={<Icon name="shield" className="h-4 w-4" />}
              actions={subscription && currentBalance === 0 ? <Chip tone="positive">Fully paid</Chip> : null}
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
                title="No active membership"
                description="Add a plan to start this member's membership. The gate shows them as 'no active plan' until then."
                action={
                  can('subscriptions.write') ? (
                    <Button onClick={() => setRenewOpen(true)} icon="plus">
                      Add membership
                    </Button>
                  ) : null
                }
              />
            )}
          </Card>

          <Card>
            <CardHeader
              title="Membership history"
              description="Every period this member has held. Nothing is ever overwritten."
              icon={<Icon name="renewals" className="h-4 w-4" />}
            />
            {memberships.length === 0 ? (
              <EmptyState icon="clock" title="No memberships yet" description="Periods appear here as they are sold." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-zinc-800/80 text-[10px] uppercase tracking-wider text-zinc-500">
                      <th scope="col" className="px-5 py-2 font-bold">Period</th>
                      <th scope="col" className="px-3 py-2 font-bold">Plan</th>
                      <th scope="col" className="px-3 py-2 font-bold">Total</th>
                      <th scope="col" className="px-3 py-2 font-bold">Paid</th>
                      <th scope="col" className="px-3 py-2 font-bold">Balance</th>
                      <th scope="col" className="px-3 py-2 font-bold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {memberships.map((period) => (
                      <tr key={period.id} className="hover:bg-zinc-800/30">
                        <td className="px-5 py-2.5 text-xs text-zinc-300">
                          {formatDate(period.start_date)} → {formatDate(period.end_date)}
                          {period.source === 'renewal' && (
                            <span className="ml-2 rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] font-bold uppercase text-zinc-400">
                              renewal
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-zinc-300">{period.plan_name}</td>
                        <td className="px-3 py-2.5 text-xs font-semibold text-zinc-200">{formatINR(period.total_paise)}</td>
                        <td className="px-3 py-2.5 text-xs text-lime-300">{formatINR(period.paid_paise)}</td>
                        <td className="px-3 py-2.5 text-xs">
                          {period.balance_paise > 0 ? (
                            <span className="font-semibold text-orange-300">{formatINR(period.balance_paise)}</span>
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge tone={PERIOD_TONE[period.status] ?? 'neutral'}>{period.status}</StatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Payments"
              description="Receipts are permanent; a mistake is voided, never deleted."
              icon={<Icon name="payments" className="h-4 w-4" />}
            />
            {payments.length === 0 ? (
              <EmptyState icon="payments" title="No payments yet" description="Collections against this member appear here." />
            ) : (
              <ul className="divide-row">
                {payments.map((payment) => (
                  <li key={payment.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-lime-300">{payment.receipt_no}</span>
                        <span className="text-xs text-zinc-400">{formatDate(payment.paid_on)}</span>
                        {payment.voided_at && <StatusBadge tone="danger">Voided</StatusBadge>}
                      </div>
                      <p className="mt-0.5 text-[11px] text-zinc-500">
                        {METHOD_LABEL[payment.method] ?? payment.method}
                        {payment.plan_name ? ` · ${payment.plan_name}` : ''}
                        {payment.reference ? ` · ${payment.reference}` : ''}
                        {payment.void_reason ? ` · ${payment.void_reason}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`text-sm font-black ${payment.voided_at ? 'text-zinc-600 line-through' : 'text-white'}`}>
                        {formatINR(payment.amount_paise)}
                      </span>
                      <Button
                        size="sm"
                        variant="subtle"
                        icon="external"
                        onClick={() => paymentsApi.receipt(payment.id).then(setReceipt)}
                        aria-label={`View receipt ${payment.receipt_no}`}
                      >
                        Receipt
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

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

      <RenewMembershipDialog
        open={renewOpen}
        memberId={member.id}
        onClose={() => setRenewOpen(false)}
        onRenewed={(newReceipt) => {
          setReceipt(newReceipt);
          reload();
        }}
      />

      {payTarget && (
        <RecordPaymentDialog
          open={Boolean(payTarget)}
          member={member}
          subscription={payTarget}
          onClose={() => setPayTarget(null)}
          onPaid={(newReceipt) => {
            setReceipt(newReceipt);
            reload();
          }}
        />
      )}

      <ReceiptDialog receipt={receipt} open={Boolean(receipt)} onClose={() => setReceipt(null)} />
    </div>
  );
}
