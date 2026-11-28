import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider.jsx';
import { dashboardApi } from '../members/api.js';
import { useAsync } from '../../hooks/useAsync.js';
import { formatCount, formatDate, initials, pluralise } from '../../lib/format.js';
import { Alert, ErrorState, PageLoader, Skeleton } from '../../components/ui/Feedback.jsx';
import { ButtonLink } from '../../components/ui/Button.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { Card, CardBody, CardHeader, SectionTitle, StatTile } from '../../components/ui/Surface.jsx';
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
 * Registration history as bars.
 *
 * The chart is decorative; the numbers are also exposed as a visually hidden table
 * so the same information is available to a screen reader (and to a test).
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
              <div className="flex h-28 w-full items-end rounded-lg bg-zinc-950/60 p-1">
                <div
                  className={`w-full rounded-md transition-all ${isCurrent ? 'bg-lime-400' : 'bg-zinc-700'}`}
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

function MiniStat({ label, value, hint, muted = false }) {
  return (
    <div className={`rounded-xl border px-3 py-2.5 ${muted ? 'border-zinc-800/60 bg-zinc-950/30' : 'border-zinc-800 bg-zinc-950/60'}`}>
      <p className={`text-[10px] font-bold uppercase tracking-wider ${muted ? 'text-zinc-600' : 'text-zinc-500'}`}>{label}</p>
      <p className={`mt-1 text-lg font-black tabular-nums ${muted ? 'text-zinc-600' : 'text-zinc-100'}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[10px] leading-relaxed text-zinc-600">{hint}</p>}
    </div>
  );
}

function RecentMembers({ members }) {
  if (members.length === 0) {
    return (
      <div className="px-5 py-10 text-center">
        <p className="text-sm font-semibold text-zinc-300">No members registered yet</p>
        <p className="mx-auto mt-1 max-w-xs text-xs text-zinc-500">
          Add the first member to see them here and at the gate lookup.
        </p>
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
          <Link
            to={`/members/${member.id}`}
            className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-zinc-800/40"
          >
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

/**
 * Dashboard.
 *
 * Honesty rules (from the brief):
 *  - no invented subscription or revenue figures;
 *  - a figure the system cannot produce yet is marked unavailable, not shown as 0;
 *  - every number on screen is an aggregate the API computed from the database.
 */
export function DashboardPage() {
  const { user } = useAuth();
  const { data, status, error, reload } = useAsync((signal) => dashboardApi.summary(signal), []);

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

  const { members, registrations, subscriptions, payments, recent_members: recentMembers } = data;
  const subscriptionsReady = Boolean(subscriptions?.available);

  return (
    <div className="space-y-6">
      {/* Greeting + primary actions */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-lime-400">{formatDate(data.as_of)}</p>
          <h2 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl">
            {greeting()}, {String(user?.name ?? '').split(' ')[0]}
          </h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-zinc-400">
            Here is the state of the register today. Membership validity and money arrive with subscriptions in
            Phase 4.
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

      {!subscriptionsReady && (
        <Alert tone="info" title="Membership statistics start with Phase 4">
          Subscriptions are not built yet, so every registered member currently has <strong>no active plan</strong>.
          The Active, Expiring and Expired figures will populate automatically once subscriptions exist — they are
          shown as <span className="font-semibold">—</span> rather than a misleading zero.
        </Alert>
      )}

      {/* Primary KPIs */}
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
          value={subscriptionsReady ? formatCount(members.active) : '—'}
          hint={subscriptionsReady ? 'Valid membership today' : 'Tracked from Phase 4'}
          tone="positive"
          muted={!subscriptionsReady}
          icon={<Icon name="shield" className="h-4 w-4" />}
        />
        <StatTile
          data-testid="kpi-inactive"
          label="Inactive members"
          value={formatCount(members.inactive)}
          hint="No active subscription on record"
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

      {/* Secondary strip */}
      <Card>
        <CardHeader
          title="This week at the counter"
          description="Registrations recorded in the member register."
          icon={<Icon name="calendar" className="h-4 w-4" />}
        />
        <CardBody className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MiniStat label="New today" value={formatCount(registrations.today)} />
          <MiniStat label="Last 7 days" value={formatCount(registrations.last_7_days)} />
          <MiniStat label="This month" value={formatCount(registrations.this_month)} />
          <MiniStat
            label="Collections"
            value="—"
            muted={!payments?.available}
            hint={payments?.available ? undefined : 'Payments arrive in Phase 4'}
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
              actions={<Link to="/members" className="text-xs font-semibold text-lime-300 hover:text-lime-200">View register</Link>}
            />
            <CardBody>
              <RegistrationChart byMonth={registrations.by_month} />
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Recently joined"
              description="The five newest members in the register."
              icon={<Icon name="users" className="h-4 w-4" />}
              actions={<Link to="/members" className="text-xs font-semibold text-lime-300 hover:text-lime-200">All members</Link>}
            />
            <RecentMembers members={recentMembers} />
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Quick actions" icon={<Icon name="spark" className="h-4 w-4" />} />
            <CardBody className="space-y-2">
              <Link
                to="/gate"
                className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-2.5 hover:border-zinc-700 hover:bg-zinc-800/40"
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-zinc-800 text-lime-300">
                  <Icon name="gate" className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-bold text-white">Check a member at the gate</span>
                  <span className="block text-[11px] text-zinc-500">Green, orange or red in one search</span>
                </span>
                <Icon name="chevronRight" className="h-3.5 w-3.5 text-zinc-600" />
              </Link>
              <Link
                to="/members?add=1"
                className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-2.5 hover:border-zinc-700 hover:bg-zinc-800/40"
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-zinc-800 text-lime-300">
                  <Icon name="plus" className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-bold text-white">Register a new member</span>
                  <span className="block text-[11px] text-zinc-500">Member ID, name, mobile</span>
                </span>
                <Icon name="chevronRight" className="h-3.5 w-3.5 text-zinc-600" />
              </Link>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Coming next"
              description="Sequenced, not forgotten."
              icon={<Icon name="clock" className="h-4 w-4" />}
            />
            <CardBody className="space-y-3">
              {[
                { phase: 4, title: 'Subscriptions & renewals', text: 'Plans, expiry dates, one-tap renewal and the expiring queue.' },
                { phase: 4, title: 'Payments & receipts', text: 'Collections, part payments, dues and WhatsApp receipts.' },
                { phase: 5, title: 'Reports', text: 'Daily collection, monthly revenue and pending dues.' },
              ].map((item) => (
                <div key={item.title} className="rounded-xl border border-dashed border-zinc-800 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-zinc-300">{item.title}</p>
                    <PhaseBadge phase={item.phase} />
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{item.text}</p>
                </div>
              ))}
            </CardBody>
          </Card>
        </div>
      </div>

      <SectionTitle
        title="Data source"
        description={`Every figure above is an aggregate the API computed from the database as of ${formatDate(data.as_of)} (${data.timezone}).`}
      />
    </div>
  );
}
