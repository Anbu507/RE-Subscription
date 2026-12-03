import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider.jsx';
import { dashboardApi } from '../members/api.js';
import { RenewMembershipDialog } from '../subscriptions/RenewMembershipDialog.jsx';
import { ReceiptDialog } from '../../components/ui/ReceiptDialog.jsx';
import { useAsync } from '../../hooks/useAsync.js';
import { formatCount, formatDate, formatINR, initials, pluralise } from '../../lib/format.js';
import { ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { Card, CardBody, CardFooter, CardHeader, SectionTitle, StatTile } from '../../components/ui/Surface.jsx';
import { PhaseBadge } from '../../components/ui/Badges.jsx';

function greeting() {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(new Date()),
  );
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Registration history as bars. The chart is decorative; the same numbers are in a
 * visually hidden table for screen readers (and for tests).
 */
function RegistrationChart({ byMonth }) {
  const max = Math.max(1, ...byMonth.map((entry) => entry.count));
  const total = byMonth.reduce((sum, entry) => sum + entry.count, 0);

  return (
    <div>
      <div className="flex items-end justify-between gap-2" aria-hidden="true">
        {byMonth.map((entry) => {
          const height = Math.max(6, Math.round((entry.count / max) * 100));
          const isCurrent = entry === byMonth.at(-1);
          return (
            <div key={entry.month} className="flex flex-1 flex-col items-center gap-2">
              <span className={`text-[11px] font-bold tabular-nums ${entry.count > 0 ? 'text-zinc-300' : 'text-zinc-600'}`}>
                {entry.count}
              </span>
              <div className="flex h-24 w-full items-end rounded-lg bg-zinc-950/60 p-1">
                <div
                  className={`w-full rounded-md ${isCurrent ? 'bg-lime-400' : 'bg-zinc-700'}`}
                  style={{ height: `${entry.count === 0 ? 3 : height}%` }}
                  title={`${entry.label}: ${pluralise(entry.count, 'registration')}`}
                />
              </div>
              <span className={`text-[11px] font-semibold ${isCurrent ? 'text-lime-300' : 'text-zinc-500'}`}>
                {entry.label}
              </span>
            </div>
          );
        })}
      </div>
      <table className="sr-only">
        <caption>Registrations per month, last {byMonth.length} months</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Registrations</th>
          </tr>
        </thead>
        <tbody>
          {byMonth.map((entry) => (
            <tr key={entry.month}>
              <th scope="row">{entry.label}</th>
              <td>{entry.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-zinc-500">
        {total === 0 ? 'No registrations in the last six months.' : `${pluralise(total, 'registration')} in the last six months.`}
      </p>
    </div>
  );
}

function MiniStat({ label, value, hint }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">{label}</p>
      <p className="mt-1 text-lg font-black tabular-nums text-zinc-100">{value}</p>
      {hint && <p className="mt-0.5 text-[10px] leading-relaxed text-zinc-600">{hint}</p>}
    </div>
  );
}

function RecentMembers({ members }) {
  if (members.length === 0) {
    return (
      <div className="px-5 py-10 text-center">
        <p className="text-sm font-semibold text-zinc-300">No members registered yet</p>
        <p className="mx-auto mt-1 max-w-xs text-xs text-zinc-500">Add the first member to see them here and at the gate.</p>
        <Link
          to="/members?add=1"
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-lime-400 px-3.5 py-2 text-xs font-bold text-zinc-950 hover:bg-lime-300"
        >
          <Icon name="plus" className="h-3.5 w-3.5" />
          Add member
        </Link>
      </div>
    );
  }

  return (
    <ul className="divide-row">
      {members.map((member) => (
        <li key={member.id}>
          <Link to={`/members/${member.id}`} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-zinc-800/40">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-zinc-800 text-[11px] font-black text-lime-300">
              {initials(member.name)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-white">{member.name}</span>
              <span className="block text-[11px] text-zinc-500">
                #{member.member_code} · joined {formatDate(member.join_date)}
              </span>
            </span>
            <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-zinc-600" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function AttentionList({ title, description, items, renderItem, emptyLabel, linkTo }) {
  return (
    <Card>
      <CardHeader
        title={title}
        description={description}
        icon={<Icon name="alert" className="h-4 w-4" />}
        actions={
          linkTo ? (
            <Link to={linkTo} className="text-xs font-semibold text-lime-300 hover:text-lime-200">
              View all
            </Link>
          ) : null
        }
      />
      {items.length === 0 ? (
        <div className="flex items-center gap-2 px-5 py-6 text-xs text-zinc-500">
          <Icon name="check" className="h-4 w-4 text-lime-400" />
          {emptyLabel}
        </div>
      ) : (
        <ul className="divide-row">{items.map(renderItem)}</ul>
      )}
    </Card>
  );
}

/**
 * Dashboard.
 *
 * Honesty rules: every figure is an SQL aggregate; cash received and value billed
 * are shown separately because they are different facts. Reports remain marked as
 * unavailable until Phase 5.
 */
export function DashboardPage() {
  const { user } = useAuth();
  const { data, status, error, reload } = useAsync((signal) => dashboardApi.summary(signal), []);

  const [renewMemberId, setRenewMemberId] = useState(null);
  const [receipt, setReceipt] = useState(null);

  if (status === 'loading') {
    return (
      <div className="space-y-6">
        <Skeleton className="h-24 w-full" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-28" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <Card>
        <ErrorState error={error} onRetry={reload} />
      </Card>
    );
  }

  const { members, registrations, money, lists, reports, recent_members: recentMembers } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-lime-400">{formatDate(data.as_of)}</p>
          <h2 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl">
            {greeting()}, {String(user?.name ?? '').split(' ')[0]}
          </h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-zinc-400">
            The register, the counter and today's money — all from the same records.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <ButtonLink to="/gate" variant="secondary" icon="gate">
            Gate lookup
          </ButtonLink>
          <ButtonLink to="/members?add=1" icon="plus">
            Add member
          </ButtonLink>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          data-testid="kpi-total"
          label="Total members"
          value={formatCount(members.total)}
          hint="Active records in the register"
          icon={<Icon name="users" className="h-4 w-4" />}
        />
        <StatTile
          data-testid="kpi-active"
          label="Active memberships"
          value={formatCount(members.active)}
          hint={`${formatCount(members.expiring)} expiring in ${data.expiring_window_days} days`}
          tone="positive"
          icon={<Icon name="shield" className="h-4 w-4" />}
        />
        <StatTile
          data-testid="kpi-inactive"
          label="Inactive members"
          value={formatCount(members.inactive)}
          hint={`${formatCount(members.no_plan)} without a plan`}
          tone={members.inactive > 0 ? 'attention' : 'neutral'}
          icon={<Icon name="alert" className="h-4 w-4" />}
        />
        <StatTile
          data-testid="kpi-archived"
          label="Archived records"
          value={formatCount(members.archived)}
          hint="Kept for history, hidden from the register"
          icon={<Icon name="archive" className="h-4 w-4" />}
        />
      </div>

      <Card>
        <CardHeader
          title="Money"
          description="Cash received and value sold are different facts, so they are shown separately."
          icon={<Icon name="payments" className="h-4 w-4" />}
          actions={
            <ButtonLink to="/payments" variant="secondary" size="sm" iconRight="chevronRight">
              Payments
            </ButtonLink>
          }
        />
        <CardBody className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MiniStat
            label="Collected today"
            value={formatINR(money.collected_today_paise)}
            hint={`${money.collected_today_count} receipt(s)`}
          />
          <MiniStat
            label="Collected this month"
            value={formatINR(money.collected_this_month_paise)}
            hint={`${money.collected_this_month_count} receipt(s)`}
          />
          <MiniStat
            label="Pending dues"
            value={formatINR(money.pending_paise)}
            hint={`${money.pending_count} period(s) unpaid`}
          />
          <MiniStat
            label="Sold this month"
            value={formatINR(money.billed_this_month_paise)}
            hint={`${money.memberships_this_month} membership(s), ${formatINR(money.admission_this_month_paise)} admission`}
          />
        </CardBody>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader
              title="Registrations, last 6 months"
              description="New members joined per month, by join date."
              icon={<Icon name="reports" className="h-4 w-4" />}
              actions={
                <Link to="/members" className="text-xs font-semibold text-lime-300 hover:text-lime-200">
                  View register
                </Link>
              }
            />
            <CardBody>
              <RegistrationChart byMonth={registrations.by_month} />
            </CardBody>
            <CardFooter className="flex flex-wrap gap-4 text-[11px] text-zinc-500">
              <span>
                New today: <strong className="text-zinc-300">{registrations.today}</strong>
              </span>
              <span>
                Last 7 days: <strong className="text-zinc-300">{registrations.last_7_days}</strong>
              </span>
              <span>
                Renewals this month: <strong className="text-zinc-300">{money.renewals_this_month}</strong>
              </span>
            </CardFooter>
          </Card>

          <Card>
            <CardHeader
              title="Recently joined"
              description="The five newest members in the register."
              icon={<Icon name="users" className="h-4 w-4" />}
              actions={
                <Link to="/members" className="text-xs font-semibold text-lime-300 hover:text-lime-200">
                  All members
                </Link>
              }
            />
            <RecentMembers members={recentMembers} />
          </Card>
        </div>

        <div className="space-y-4">
          <AttentionList
            title="Expiring soon"
            description={`Memberships ending within ${data.expiring_window_days} days.`}
            items={lists.expiring}
            linkTo="/renewals"
            emptyLabel="Nobody is expiring this week."
            renderItem={(item) => (
              <li key={item.subscription_id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                <div className="min-w-0">
                  <Link
                    to={`/members/${item.member_id}`}
                    className="block truncate text-xs font-semibold text-white hover:text-lime-300"
                  >
                    {item.name}
                  </Link>
                  <p className="text-[11px] text-zinc-500">
                    #{item.member_code} · {item.days_remaining} day(s) left
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setRenewMemberId(item.member_id)}>
                  Renew
                </Button>
              </li>
            )}
          />

          <AttentionList
            title="Unpaid balances"
            description="Money still owed on a period already held."
            items={lists.dues}
            linkTo="/payments"
            emptyLabel="Every period is fully paid."
            renderItem={(item) => (
              <li key={item.subscription_id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                <div className="min-w-0">
                  <Link
                    to={`/members/${item.member_id}`}
                    className="block truncate text-xs font-semibold text-white hover:text-lime-300"
                  >
                    {item.name}
                  </Link>
                  <p className="text-[11px] text-orange-300">{formatINR(item.balance_paise)} due</p>
                </div>
                <ButtonLink to={`/members/${item.member_id}`} variant="secondary" size="sm">
                  Open
                </ButtonLink>
              </li>
            )}
          />

          <Card>
            <CardHeader
              title="Reports &amp; exports"
              description="Anything from a day to three years, with a CSV for the accountant."
              icon={<Icon name="reports" className="h-4 w-4" />}
            />
            <CardBody className="space-y-3">
              <p className="text-[11px] leading-relaxed text-zinc-500">
                Cash collected, value sold, plan mix and aged dues — plus exports of receipts, members and periods.
              </p>
              <ButtonLink to="/reports" variant="secondary" size="sm" icon="reports" iconRight="chevronRight">
                Open reports
              </ButtonLink>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Coming next" description="Sequenced, not forgotten." icon={<Icon name="clock" className="h-4 w-4" />} />
            <CardBody className="space-y-3">
              <div className="rounded-xl border border-dashed border-zinc-800 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-zinc-300">Migration &amp; go-live</p>
                  <PhaseBadge phase={6} />
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                  Import the existing register, deploy with HTTPS, and a rehearsed restore.
                </p>
              </div>
              <p className="text-[11px] leading-relaxed text-zinc-600">
                {reports?.available === false ? reports.reason : null}
              </p>
            </CardBody>
          </Card>
        </div>
      </div>

      <SectionTitle
        title="Data source"
        description={`Every figure above is an aggregate the API computed from the database as of ${formatDate(data.as_of)} (${data.timezone}).`}
      />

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
