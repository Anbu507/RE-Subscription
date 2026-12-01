import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { METHOD_LABEL, paymentsApi } from './api.js';
import { RecordPaymentDialog } from './RecordPaymentDialog.jsx';
import { membersApi } from '../members/api.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useAsync, useDebounced } from '../../hooks/useAsync.js';
import { useToast } from '../../components/ui/Toast.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { SearchInput } from '../../components/ui/Form.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Surface.jsx';
import { EmptyState, ErrorState, Skeleton, SkeletonTable } from '../../components/ui/Feedback.jsx';
import { Chip, StatusBadge } from '../../components/ui/Badges.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import { ConfirmDialog } from '../../components/ui/Modal.jsx';
import { Field, Textarea } from '../../components/ui/Form.jsx';
import { ReceiptDialog } from '../../components/ui/ReceiptDialog.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { formatDate, formatINR, todayISO } from '../../lib/format.js';
import { Alert } from '../../components/ui/Feedback.jsx';

function DailySummary({ data }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[1.2fr_2fr]">
      <div className="rounded-2xl border border-lime-400/30 bg-lime-400/5 p-4">
        <p className="text-[10px] font-bold uppercase tracking-wider text-lime-300">Collected today</p>
        <p className="mt-1 text-3xl font-black text-lime-200">{formatINR(data?.total_paise ?? 0)}</p>
        <p className="mt-0.5 text-[11px] text-zinc-500">{data?.count ?? 0} receipt(s) · {formatDate(data?.date ?? todayISO())}</p>
      </div>
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
        <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">By method</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {(data?.by_method ?? []).length === 0 && <span className="text-xs text-zinc-500">Nothing collected yet today.</span>}
          {(data?.by_method ?? []).map((row) => (
            <span
              key={row.method}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-1 text-xs"
            >
              <span className="font-semibold text-zinc-300">{METHOD_LABEL[row.method] ?? row.method}</span>
              <span className="font-black text-white">{formatINR(row.amount_paise)}</span>
              <span className="text-[10px] text-zinc-500">×{row.count}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Payments: the day's cash-up, the collection history, and who still owes money.
 */
export function PaymentsPage() {
  const { can } = useAuth();
  const toast = useToast();

  const [dateFilter, setDateFilter] = useState(todayISO());
  const [page, setPage] = useState(1);
  const [duesQuery, setDuesQuery] = useState('');
  const debouncedDues = useDebounced(duesQuery.trim(), 300);

  const [receipt, setReceipt] = useState(null);
  const [collectTarget, setCollectTarget] = useState(null);
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  const daily = useAsync((signal) => paymentsApi.daily(todayISO(), signal), []);
  const payments = useAsync(
    (signal) => paymentsApi.list({ from: dateFilter, to: dateFilter, page, page_size: 15 }),
    [dateFilter, page],
  );
  const dues = useAsync(
    (signal) => membersApi.list({ dues: 'true', status: 'active', q: debouncedDues || undefined, page_size: 10 }),
    [debouncedDues],
  );

  const rows = payments.data?.data ?? [];
  const meta = payments.data?.meta;
  const dueRows = useMemo(() => dues.data?.data ?? [], [dues.data]);

  const confirmVoid = async () => {
    if (voidReason.trim().length < 3) return;
    setVoiding(true);
    try {
      await paymentsApi.voidPayment(voidTarget.id, voidReason.trim());
      toast.success('Payment voided', 'The balance is owed again and the receipt is kept as voided.');
      setVoidTarget(null);
      setVoidReason('');
      payments.reload();
      daily.reload();
      dues.reload();
    } catch (apiError) {
      toast.error('Could not void the payment', apiError.message);
    } finally {
      setVoiding(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">Payments</h2>
          <p className="mt-1 text-sm text-zinc-400">Money received, receipts, and what is still owed.</p>
        </div>
        <Button variant="secondary" icon="renewals" onClick={() => { daily.reload(); payments.reload(); dues.reload(); }}>
          Refresh
        </Button>
      </div>

      {daily.status === 'loading' ? (
        <Skeleton className="h-28 w-full" />
      ) : daily.status === 'error' ? (
        <Card>
          <ErrorState error={daily.error} onRetry={daily.reload} />
        </Card>
      ) : (
        <DailySummary data={daily.data} />
      )}

      <Card>
        <CardHeader
          title="Collections"
          description="Every receipt recorded for the selected day."
          icon={<Icon name="payments" className="h-4 w-4" />}
          actions={
            <label className="flex items-center gap-2 text-[11px] text-zinc-500">
              <span className="font-semibold uppercase tracking-wider">Day</span>
              <input
                type="date"
                value={dateFilter}
                onChange={(event) => {
                  setDateFilter(event.target.value);
                  setPage(1);
                }}
                className="h-8 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-xs text-zinc-200"
              />
            </label>
          }
        />

        {payments.status === 'loading' && <SkeletonTable rows={4} columns={5} />}
        {payments.status === 'error' && <ErrorState error={payments.error} onRetry={payments.reload} />}

        {payments.status === 'success' && rows.length === 0 && (
          <EmptyState
            icon="payments"
            title="No payments on this day"
            description="When you collect money — at registration, a renewal, or against dues — the receipt appears here."
          />
        )}

        {payments.status === 'success' && rows.length > 0 && (
          <>
            <ul className="divide-row">
              {rows.map((payment) => (
                <li key={payment.id} data-testid="payment-row" data-receipt={payment.receipt_no} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-bold text-lime-300">{payment.receipt_no}</span>
                      <Link to={`/members/${payment.member_id}`} className="text-sm font-semibold text-white hover:text-lime-300">
                        {payment.member_name}
                      </Link>
                      <span className="font-mono text-[11px] text-zinc-500">#{payment.member_code}</span>
                      {payment.voided_at && <StatusBadge tone="danger">Voided</StatusBadge>}
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-500">
                      {formatDate(payment.paid_on)} · {METHOD_LABEL[payment.method] ?? payment.method}
                      {payment.plan_name ? ` · ${payment.plan_name}` : ''}
                      {payment.reference ? ` · ${payment.reference}` : ''}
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
                    {can('payments.void') && !payment.voided_at && (
                      <Button size="sm" variant="danger" icon="close" onClick={() => setVoidTarget(payment)} aria-label="Void payment">
                        Void
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <div className="border-t border-zinc-800/80">
              <Pagination
                page={meta.page}
                totalPages={meta.total_pages}
                total={meta.total}
                pageSize={meta.page_size}
                onPageChange={setPage}
                itemLabel="payments"
              />
            </div>
          </>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Outstanding dues"
          description="Members with an unpaid balance on a period they already hold."
          icon={<Icon name="alert" className="h-4 w-4" />}
        />
        <div className="border-b border-zinc-800/80 px-5 py-3">
          <SearchInput
            value={duesQuery}
            onChange={setDuesQuery}
            placeholder="Find a member by ID, name or mobile…"
            label="Search members with dues"
            className="sm:max-w-sm"
          />
        </div>

        {dues.status === 'loading' && <SkeletonTable rows={3} columns={4} />}
        {dues.status === 'error' && <ErrorState error={dues.error} onRetry={dues.reload} />}

        {dues.status === 'success' && dueRows.length === 0 && (
          <EmptyState icon="check" title="Nothing outstanding" description="Every recorded membership period is fully paid." />
        )}

        {dues.status === 'success' && dueRows.length > 0 && (
          <ul className="divide-row">
            {dueRows.map((view) => (
              <li key={view.member.id} data-testid="due-row" data-code={view.member.member_code} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/members/${view.member.id}`} className="text-sm font-semibold text-white hover:text-lime-300">
                      {view.member.name}
                    </Link>
                    <span className="font-mono text-[11px] text-zinc-500">#{view.member.member_code}</span>
                    <Chip tone="attention">Owes {formatINR(view.outstanding_paise)}</Chip>
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {view.subscription?.plan_name ?? 'Membership'} · {formatDate(view.subscription?.start_date)} –{' '}
                    {formatDate(view.subscription?.end_date)}
                  </p>
                </div>
                <Button
                  size="sm"
                  icon="payments"
                  data-testid="collect-button"
                  onClick={() =>
                    setCollectTarget({
                      member: view.member,
                      subscription: view.subscription,
                    })
                  }
                >
                  Collect
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Alert tone="info" title="Receipts are never deleted">
        A mistake is voided, not removed: the number stays on the books, the balance is owed again, and the audit trail
        records who voided it and why.
      </Alert>

      {collectTarget && (
        <RecordPaymentDialog
          open={Boolean(collectTarget)}
          member={collectTarget.member}
          subscription={collectTarget.subscription}
          onClose={() => setCollectTarget(null)}
          onPaid={(newReceipt) => {
            setReceipt(newReceipt);
            daily.reload();
            payments.reload();
            dues.reload();
          }}
        />
      )}

      <ReceiptDialog receipt={receipt} open={Boolean(receipt)} onClose={() => setReceipt(null)} />

      <ConfirmDialog
        open={Boolean(voidTarget)}
        onClose={() => {
          setVoidTarget(null);
          setVoidReason('');
        }}
        onConfirm={confirmVoid}
        loading={voiding}
        title="Void this payment?"
        description="The receipt stays on record marked voided, and the amount is owed again."
        confirmLabel="Void payment"
      >
        <div className="space-y-3">
          {voidTarget && (
            <p className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-300">
              <span className="font-mono font-bold text-lime-300">{voidTarget.receipt_no}</span> · {voidTarget.member_name} ·{' '}
              {formatINR(voidTarget.amount_paise)}
            </p>
          )}
          <Field label="Reason" htmlFor="void-reason" required>
            <Textarea
              id="void-reason"
              rows={2}
              value={voidReason}
              onChange={(event) => setVoidReason(event.target.value)}
              placeholder="e.g. entered twice / wrong member"
              data-autofocus
            />
          </Field>
        </div>
      </ConfirmDialog>
    </div>
  );
}
