import { useState } from 'react';
import { Link } from 'react-router-dom';
import { subscriptionsApi } from '../subscriptions/api.js';
import { useAsync } from '../../hooks/useAsync.js';
import { RenewMembershipDialog } from '../subscriptions/RenewMembershipDialog.jsx';
import { ReceiptDialog } from '../../components/ui/ReceiptDialog.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Surface.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { Chip, StatusBadge } from '../../components/ui/Badges.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { daysRemainingLabel, formatDate, formatINR, pluralise } from '../../lib/format.js';

function QueueRow({ item, onRenew }) {
  const expired = item.bucket === 'expired';
  return (
    <li data-testid="queue-row" data-code={item.member_code} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/members/${item.member_id}`} className="text-sm font-semibold text-white hover:text-lime-300">
            {item.name}
          </Link>
          <span className="font-mono text-[11px] text-zinc-500">#{item.member_code}</span>
          <StatusBadge tone={expired ? 'danger' : 'attention'}>{expired ? 'Expired' : 'Expiring'}</StatusBadge>
          {item.balance_paise > 0 && <Chip tone="attention">Dues {formatINR(item.balance_paise)}</Chip>}
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">
          {item.plan_name} · ended {formatDate(item.end_date)} · {daysRemainingLabel(item.days_remaining)}
          {item.mobile ? ` · ${item.mobile}` : ''}
        </p>
      </div>
      <Button size="sm" variant={expired ? 'primary' : 'secondary'} icon="renewals" onClick={() => onRenew(item.member_id)}>
        Renew
      </Button>
    </li>
  );
}

/**
 * The renewal queue: who is expiring, who has lapsed, and one button to fix it.
 */
export function RenewalsPage() {
  const { data, status, error, reload } = useAsync((signal) => subscriptionsApi.queue(signal), []);
  const [renewMemberId, setRenewMemberId] = useState(null);
  const [receipt, setReceipt] = useState(null);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">Renewals</h2>
        <p className="mt-1 text-sm text-zinc-400">
          Everyone whose membership is ending soon or has already lapsed. Renew in two taps.
        </p>
      </div>

      {status === 'loading' && (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      )}

      {status === 'error' && (
        <Card>
          <ErrorState error={error} onRetry={reload} />
        </Card>
      )}

      {status === 'success' && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-orange-500/30 bg-orange-500/5 p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-orange-300">Expiring soon</p>
              <p className="mt-1 text-2xl font-black text-orange-200">{data.counts.expiring}</p>
              <p className="mt-0.5 text-[11px] text-zinc-500">within {data.window_days} days</p>
            </div>
            <div className="rounded-2xl border border-red-500/30 bg-red-500/5 p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-red-300">Already expired</p>
              <p className="mt-1 text-2xl font-black text-red-200">{data.counts.expired}</p>
              <p className="mt-0.5 text-[11px] text-zinc-500">need a renewal or a decision</p>
            </div>
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">As of</p>
              <p className="mt-1 text-lg font-black text-white">{formatDate(data.as_of)}</p>
              <p className="mt-0.5 text-[11px] text-zinc-500">Asia/Kolkata business day</p>
            </div>
          </div>

          <Card>
            <CardHeader
              title="Expiring soon"
              description={`${pluralise(data.counts.expiring, 'membership')} ending in the next ${data.window_days} days.`}
              icon={<Icon name="clock" className="h-4 w-4" />}
            />
            {data.expiring.length === 0 ? (
              <EmptyState
                icon="check"
                title="Nothing expiring this week"
                description="Everyone with a plan is valid beyond the reminder window."
              />
            ) : (
              <ul className="divide-row">
                {data.expiring.map((item) => (
                  <QueueRow key={item.subscription_id} item={item} onRenew={setRenewMemberId} />
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Expired memberships"
              description={`${pluralise(data.counts.expired, 'membership')} already past their expiry date.`}
              icon={<Icon name="alert" className="h-4 w-4" />}
            />
            {data.expired.length === 0 ? (
              <EmptyState icon="check" title="No lapsed memberships" description="Nobody is past their expiry date." />
            ) : (
              <ul className="divide-row">
                {data.expired.map((item) => (
                  <QueueRow key={item.subscription_id} item={item} onRenew={setRenewMemberId} />
                ))}
              </ul>
            )}
          </Card>

          <CardBody className="rounded-2xl border border-zinc-800 bg-zinc-900/40 text-center text-[11px] text-zinc-500">
            Renewing keeps the old period and its payment, and starts the new one the day after the current expiry — or
            today, if the membership already lapsed.
          </CardBody>
        </>
      )}

      <RenewMembershipDialog
        open={Boolean(renewMemberId)}
        memberId={renewMemberId}
        onClose={() => setRenewMemberId(null)}
        onRenewed={(newReceipt) => {
          setReceipt(newReceipt);
          reload();
        }}
      />

      <ReceiptDialog receipt={receipt} open={Boolean(receipt)} onClose={() => setReceipt(null)} />
    </div>
  );
}
