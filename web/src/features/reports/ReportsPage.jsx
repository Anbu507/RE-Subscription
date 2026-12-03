import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { rangePresets, reportsApi } from './api.js';
import { METHOD_LABEL } from '../payments/api.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { useAsync } from '../../hooks/useAsync.js';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Surface.jsx';
import { EmptyState, ErrorState, Skeleton, SkeletonTable, Alert } from '../../components/ui/Feedback.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { Chip } from '../../components/ui/Badges.jsx';
import { formatDate, formatINR, todayISO } from '../../lib/format.js';

/** Two bars per bucket: what was sold, and what was actually collected. */
function RevenueChart({ series }) {
  const max = Math.max(1, ...series.map((row) => Math.max(row.sold_paise, row.collected_paise)));
  const showEvery = series.length > 16 ? Math.ceil(series.length / 12) : 1;

  return (
    <div>
      <div className="flex items-end gap-1.5 overflow-hidden" aria-hidden="true" style={{ height: 176 }}>
        {series.map((row, index) => {
          const soldHeight = Math.round((row.sold_paise / max) * 140);
          const collectedHeight = Math.round((row.collected_paise / max) * 140);
          const label = series.length > 31 ? row.key.slice(5) : String(row.day ?? row.key.slice(5, 7));
          return (
            <div key={row.key} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${row.label}: sold ${formatINR(row.sold_paise)}, collected ${formatINR(row.collected_paise)}`}>
              <div className="flex w-full items-end justify-center gap-[2px]">
                <div className="w-1/2 rounded-t bg-zinc-600" style={{ height: Math.max(2, soldHeight) }} />
                <div className="w-1/2 rounded-t bg-lime-400" style={{ height: Math.max(2, collectedHeight) }} />
              </div>
              {index % showEvery === 0 && (
                <span className="truncate text-[9px] text-zinc-600">{label}</span>
              )}
            </div>
          );
        })}
      </div>
      <table className="sr-only">
        <caption>Value sold and cash collected per period</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">Sold (INR)</th>
            <th scope="col">Collected (INR)</th>
          </tr>
        </thead>
        <tbody>
          {series.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              <td>{(row.sold_paise / 100).toFixed(2)}</td>
              <td>{(row.collected_paise / 100).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-zinc-600" /> Sold (value of periods)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-lime-400" /> Collected (cash received)
        </span>
      </div>
    </div>
  );
}

function Kpi({ label, value, hint, tone = 'neutral', testId }) {
  const toneClass = {
    positive: 'text-lime-300',
    attention: 'text-orange-300',
    danger: 'text-red-300',
    neutral: 'text-white',
  }[tone];

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4" data-testid={testId}>
      <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">{label}</p>
      <p className={`mt-1 text-2xl font-black tabular-nums ${toneClass}`}>{value}</p>
      {hint && <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{hint}</p>}
    </div>
  );
}

/**
 * Reports: the owner's questions with real answers.
 *
 * Owner-only (reports.revenue / export). Staff see the day's cash-up and dues on the
 * dashboard and payments screens, but not revenue reporting or bulk exports.
 */
export function ReportsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const today = todayISO();
  const presets = useMemo(() => rangePresets(today), [today]);

  const [presetId, setPresetId] = useState('month');
  const [from, setFrom] = useState(presets.find((preset) => preset.id === 'month').from);
  const [to, setTo] = useState(today);
  const [downloading, setDownloading] = useState(null);

  const allowed = can('reports.revenue');
  const { data, status, error, reload } = useAsync(
    (signal) => (allowed ? reportsApi.summary({ from, to }) : Promise.resolve(null)),
    [from, to, allowed],
  );

  const applyPreset = (preset) => {
    setPresetId(preset.id);
    setFrom(preset.from);
    setTo(preset.to);
  };

  const exportKind = async (kind) => {
    setDownloading(kind);
    try {
      const result = await reportsApi.downloadCsv(kind, { from, to });
      toast.success('Export ready', `${result.filename} (${result.rows} row${result.rows === 1 ? '' : 's'})`);
    } catch (exportError) {
      toast.error('Could not export', exportError.message);
    } finally {
      setDownloading(null);
    }
  };

  if (!allowed) {
    return (
      <Card>
        <EmptyState
          icon="reports"
          title="Reports are owner-only"
          description="Revenue reports and data exports are restricted to the owner. Your dashboard still shows today's collection and who owes money."
          action={
            <ButtonLink to="/" variant="secondary" icon="chevronLeft">
              Back to dashboard
            </ButtonLink>
          }
        />
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">Reports</h2>
          <p className="mt-1 text-sm text-zinc-400">
            What came in, what was sold, and who still owes — from the same records as the counter.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {['payments', 'members', 'subscriptions'].map((kind) => (
            <Button
              key={kind}
              variant="secondary"
              size="sm"
              icon="download"
              loading={downloading === kind}
              onClick={() => exportKind(kind)}
              data-testid={`export-${kind}`}
            >
              {kind === 'payments' ? 'Receipts CSV' : kind === 'members' ? 'Members CSV' : 'Periods CSV'}
            </Button>
          ))}
        </div>
      </div>

      {/* Range */}
      <Card>
        <CardBody className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap gap-1.5">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                aria-pressed={presetId === preset.id}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  presetId === preset.id
                    ? 'border-lime-400 bg-lime-400/10 text-lime-200'
                    : 'border-zinc-800 bg-zinc-950/40 text-zinc-400 hover:border-zinc-700'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="flex flex-1 flex-wrap items-end justify-end gap-2">
            <label className="text-[11px] text-zinc-500">
              <span className="mb-1 block font-bold uppercase tracking-wider">From</span>
              <input
                type="date"
                value={from}
                max={to}
                onChange={(event) => {
                  setFrom(event.target.value);
                  setPresetId(null);
                }}
                className="h-8 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-xs text-zinc-200"
                data-testid="report-from"
              />
            </label>
            <label className="text-[11px] text-zinc-500">
              <span className="mb-1 block font-bold uppercase tracking-wider">To</span>
              <input
                type="date"
                value={to}
                min={from}
                onChange={(event) => {
                  setTo(event.target.value);
                  setPresetId(null);
                }}
                className="h-8 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-xs text-zinc-200"
                data-testid="report-to"
              />
            </label>
            <Button variant="ghost" size="sm" icon="refresh" onClick={reload}>
              Refresh
            </Button>
          </div>
        </CardBody>
      </Card>

      {status === 'loading' && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      )}

      {status === 'error' && (
        <Card>
          <ErrorState error={error} onRetry={reload} />
        </Card>
      )}

      {status === 'success' && data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi
              testId="kpi-collected"
              label="Collected"
              value={formatINR(data.collected.totalPaise)}
              hint={`${data.collected.count} receipt(s)`}
              tone="positive"
            />
            <Kpi
              testId="kpi-sold"
              label="Sold"
              value={formatINR(data.sold.totalPaise)}
              hint={`${data.sold.memberships} membership(s), ${formatINR(data.sold.admissionPaise)} admission`}
            />
            <Kpi
              testId="kpi-outstanding"
              label="Outstanding"
              value={formatINR(data.outstanding.totalPaise)}
              hint={`${data.outstanding.count} period(s), oldest ${data.outstanding.oldest_days} day(s)`}
              tone={data.outstanding.totalPaise > 0 ? 'attention' : 'neutral'}
            />
            <Kpi
              testId="kpi-voided"
              label="Voided"
              value={formatINR(data.voided.totalPaise)}
              hint={`${data.voided.count} receipt(s) reversed`}
              tone={data.voided.count > 0 ? 'danger' : 'neutral'}
            />
          </div>

          <Card>
            <CardHeader
              title="Sold vs collected"
              description={`${data.range.granularity === 'daily' ? 'Day by day' : 'Month by month'} between ${formatDate(data.range.from)} and ${formatDate(data.range.to)}.`}
              icon={<Icon name="reports" className="h-4 w-4" />}
              actions={<Chip tone="neutral">{data.range.days} day(s)</Chip>}
            />
            <CardBody>
              <RevenueChart series={data.series} />
            </CardBody>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Payment methods"
                description="How the money actually arrives."
                icon={<Icon name="payments" className="h-4 w-4" />}
              />
              {data.collected.by_method.length === 0 ? (
                <EmptyState icon="payments" title="Nothing collected in this range" description="Try a wider date range." />
              ) : (
                <ul className="divide-row">
                  {data.collected.by_method.map((row) => (
                    <li key={row.method} className="flex items-center justify-between gap-3 px-5 py-3">
                      <span className="text-sm font-semibold text-zinc-200">{METHOD_LABEL[row.method] ?? row.method}</span>
                      <span className="flex items-center gap-3">
                        <span className="text-[11px] text-zinc-500">{row.count} receipt(s)</span>
                        <span className="text-sm font-black text-white">{formatINR(row.amountPaise)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Plans sold"
                description="Which plans people actually buy."
                icon={<Icon name="shield" className="h-4 w-4" />}
              />
              {data.plan_mix.length === 0 ? (
                <EmptyState icon="shield" title="No memberships sold in this range" description="Nothing to break down." />
              ) : (
                <ul className="divide-row">
                  {data.plan_mix.map((row) => (
                    <li key={row.plan_code} className="flex items-center justify-between gap-3 px-5 py-3">
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-zinc-200">{row.plan_name}</span>
                        <span className="block font-mono text-[10px] uppercase text-zinc-600">{row.plan_code}</span>
                      </span>
                      <span className="flex items-center gap-3">
                        <span className="text-[11px] text-zinc-500">{row.memberships} sold</span>
                        <span className="text-sm font-black text-white">{formatINR(row.totalPaise)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card>
            <CardHeader
              title="Outstanding dues"
              description="Aged since the period started — that is when the gym expected the money."
              icon={<Icon name="alert" className="h-4 w-4" />}
              actions={
                <ButtonLink to="/payments" variant="secondary" size="sm" iconRight="chevronRight">
                  Collect
                </ButtonLink>
              }
            />
            <CardBody className="grid gap-3 sm:grid-cols-4">
              {data.outstanding.buckets.map((bucket) => (
                <div key={bucket.label} className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">{bucket.label}</p>
                  <p className="mt-1 text-lg font-black text-zinc-100">{formatINR(bucket.amount_paise)}</p>
                  <p className="text-[10px] text-zinc-600">{bucket.count} period(s)</p>
                </div>
              ))}
            </CardBody>
            {data.outstanding.debtors.length === 0 ? (
              <div className="flex items-center gap-2 px-5 py-5 text-xs text-zinc-500">
                <Icon name="check" className="h-4 w-4 text-lime-400" />
                Every period sold is fully paid.
              </div>
            ) : (
              <div className="overflow-x-auto border-t border-zinc-800/80">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-zinc-500">
                      <th scope="col" className="px-5 py-2 font-bold">Member</th>
                      <th scope="col" className="px-3 py-2 font-bold">Period</th>
                      <th scope="col" className="px-3 py-2 font-bold">Balance</th>
                      <th scope="col" className="px-3 py-2 font-bold">Waiting</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {data.outstanding.debtors.map((debtor) => (
                      <tr key={debtor.subscription_id} className="hover:bg-zinc-800/30">
                        <td className="px-5 py-2.5">
                          <Link to={`/members/${debtor.member_id}`} className="text-xs font-semibold text-white hover:text-lime-300">
                            {debtor.name}
                          </Link>
                          <span className="ml-2 font-mono text-[10px] text-zinc-500">#{debtor.member_code}</span>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-zinc-400">
                          {formatDate(debtor.start_date)} → {formatDate(debtor.end_date)}
                        </td>
                        <td className="px-3 py-2.5 text-xs font-bold text-orange-300">{formatINR(debtor.balance_paise)}</td>
                        <td className="px-3 py-2.5 text-xs text-zinc-400">{debtor.days_owing} day(s)</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Alert tone="info" title="How these numbers are made">
            Cash received and value sold are different facts, so they are never added together. Voided receipts are
            reported separately instead of being quietly subtracted, and every export is written to the audit trail with
            its date range and row count.
          </Alert>
        </>
      )}
    </div>
  );
}
