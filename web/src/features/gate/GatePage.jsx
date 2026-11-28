import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { membersApi } from '../members/api.js';
import { useAsync, useDebounced } from '../../hooks/useAsync.js';
import { Link as RouterLink } from 'react-router-dom';
import { daysRemainingLabel, formatDate, formatINR, initials, statusMeta } from '../../lib/format.js';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { Card, CardBody } from '../../components/ui/Surface.jsx';
import { Alert, EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { Chip, PhaseBadge, StatusBadge } from '../../components/ui/Badges.jsx';

/**
 * The visual verdict. These are the three colours the gym owner already reads at a
 * glance — green, orange, red — kept exactly, with the label spelled out for
 * anyone who is colour-blind.
 */
const VERDICTS = {
  active: {
    label: 'ACTIVE',
    headline: 'Membership valid',
    ring: 'border-lime-400/50 bg-lime-400/[0.06]',
    accent: 'bg-lime-400 text-zinc-950',
    text: 'text-lime-300',
    tone: 'positive',
  },
  expiring: {
    label: 'EXPIRING SOON',
    headline: 'Renew at the counter',
    ring: 'border-orange-500/50 bg-orange-500/[0.06]',
    accent: 'bg-orange-500 text-zinc-950',
    text: 'text-orange-300',
    tone: 'attention',
  },
  expired: {
    label: 'EXPIRED',
    headline: 'Membership has lapsed',
    ring: 'border-red-500/50 bg-red-500/[0.06]',
    accent: 'bg-red-500 text-white',
    text: 'text-red-300',
    tone: 'danger',
  },
  no_plan: {
    label: 'NO ACTIVE PLAN',
    headline: 'No subscription on record',
    ring: 'border-red-500/50 bg-red-500/[0.06]',
    accent: 'bg-red-500 text-white',
    text: 'text-red-300',
    tone: 'danger',
  },
  cancelled: {
    label: 'CANCELLED',
    headline: 'Subscription cancelled',
    ring: 'border-red-500/50 bg-red-500/[0.06]',
    accent: 'bg-red-500 text-white',
    text: 'text-red-300',
    tone: 'danger',
  },
};

function verdictFor(status) {
  return VERDICTS[status] ?? VERDICTS.no_plan;
}

function MemberResultCard({ view }) {
  const verdict = verdictFor(view.status);
  const archived = view.flags?.archived;
  const hasDues = view.flags?.has_dues;

  return (
    <article
      data-testid="gate-result"
      data-status={view.status}
      data-code={view.member.member_code}
      className={`overflow-hidden rounded-2xl border-2 ${verdict.ring} ${archived ? 'opacity-80' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-lg px-3 py-1.5 text-xs font-black tracking-widest ${verdict.accent}`}>{verdict.label}</span>
          <span className={`text-sm font-bold ${verdict.text}`}>{verdict.headline}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {archived && <StatusBadge tone="neutral">Archived</StatusBadge>}
          {hasDues && <Chip tone="attention">Dues {formatINR(view.outstanding_paise)}</Chip>}
          <span className="rounded-lg bg-black/30 px-2.5 py-1 text-xs font-bold text-zinc-200">
            {view.status === 'no_plan' || view.status === 'cancelled'
              ? '—'
              : daysRemainingLabel(view.days_remaining)}
          </span>
        </div>
      </div>

      <div className="grid gap-4 px-4 py-4 sm:grid-cols-[auto_1fr] sm:px-5">
        <span className="grid h-12 w-12 place-items-center rounded-xl bg-zinc-800 text-sm font-black text-lime-300">
          {initials(view.member.name)}
        </span>

        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="text-xl font-black tracking-tight text-white">{view.member.name}</h3>
            <span className="font-mono text-sm font-bold text-lime-300">#{view.member.member_code}</span>
          </div>

          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Plan</dt>
              <dd className="mt-0.5 font-semibold text-zinc-200">
                {view.subscription ? view.subscription.plan_name : 'No plan'}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Valid until</dt>
              <dd className="mt-0.5 font-semibold text-zinc-200">
                {view.subscription ? formatDate(view.subscription.end_date) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Mobile</dt>
              <dd className="mt-0.5 font-semibold text-zinc-200">{view.member.mobile ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Balance</dt>
              <dd className="mt-0.5 font-semibold text-zinc-200">
                {view.outstanding_paise ? formatINR(view.outstanding_paise) : '—'}
              </dd>
            </div>
          </dl>

          {archived && (
            <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-zinc-400">
              <Icon name="archive" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              This member is archived. Restore the record before registering a new subscription.
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <RouterLink
              to={`/members/${view.member.id}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-3 py-1.5 text-xs font-bold text-zinc-100 hover:bg-zinc-700"
            >
              Open profile
              <Icon name="chevronRight" className="h-3.5 w-3.5" />
            </RouterLink>
            {view.status !== 'active' && !archived && (
              <span className="inline-flex items-center gap-2 rounded-lg border border-dashed border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-400">
                Renewal
                <PhaseBadge phase={4} />
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

/**
 * Gate lookup — the screen the original app did best, so it stays minimal:
 * one field, instant answer, the three colours, days remaining.
 */
export function GatePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState(searchParams.get('q') ?? '');
  const debouncedQuery = useDebounced(query.trim(), 250);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const next = query.trim();
    setSearchParams(next ? { q: next } : {}, { replace: true });
  }, [query, setSearchParams]);

  const { data, status, error, reload } = useAsync(
    (signal) => membersApi.lookup(debouncedQuery, 6),
    [debouncedQuery],
    { enabled: debouncedQuery.length > 0 },
  );

  const results = useMemo(() => data ?? [], [data]);
  const hasQuery = debouncedQuery.length > 0;

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden">
        <div className="border-b border-zinc-800/80 bg-gradient-to-b from-zinc-900 to-zinc-900/40 px-5 py-5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="gate-search" className="text-[11px] font-bold uppercase tracking-[0.16em] text-lime-400">
              Instant gate check
            </label>
            <p className="text-[11px] text-zinc-500">Member ID is fastest · name and mobile also work</p>
          </div>

          <div className="relative mt-2">
            <Icon name="search" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-500" />
            <input
              id="gate-search"
              ref={inputRef}
              type="search"
              inputMode="search"
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setQuery('');
                if (event.key === 'Enter' && results.length === 1) {
                  navigate(`/members/${results[0].member.id}`);
                }
              }}
              placeholder="Enter Member ID, name or mobile…"
              className="h-14 w-full rounded-xl border-2 border-zinc-700 bg-zinc-950 pl-12 pr-12 text-lg font-bold text-white placeholder:font-medium placeholder:text-zinc-600 focus:border-lime-400 sm:h-16 sm:text-2xl [&::-webkit-search-cancel-button]:hidden"
              aria-describedby="gate-help"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-2 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                aria-label="Clear search"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            )}
          </div>
          <p id="gate-help" className="mt-2 text-[11px] text-zinc-500">
            Press <kbd className="rounded border border-zinc-700 bg-zinc-800 px-1 text-[10px]">Enter</kbd> on a single
            match to open the profile, <kbd className="rounded border border-zinc-700 bg-zinc-800 px-1 text-[10px]">Esc</kbd> to clear.
          </p>
        </div>

        <CardBody className="bg-zinc-950/30">
          {/* Idle */}
          {!hasQuery && (
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                { status: 'active', text: 'Membership valid — let them in.' },
                { status: 'expiring', text: 'Expires within 7 days — remind them.' },
                { status: 'expired', text: 'Lapsed or no plan — collect the renewal.' },
              ].map((item) => {
                const verdict = verdictFor(item.status);
                return (
                  <div key={item.status} className={`rounded-xl border ${verdict.ring} px-3.5 py-3`}>
                    <span className={`inline-flex rounded-md px-2 py-0.5 text-[10px] font-black tracking-widest ${verdict.accent}`}>
                      {verdict.label}
                    </span>
                    <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">{item.text}</p>
                  </div>
                );
              })}
            </div>
          )}

          {hasQuery && status === 'loading' && (
            <div className="space-y-3">
              <Skeleton className="h-28 w-full" />
            </div>
          )}

          {hasQuery && status === 'error' && <ErrorState error={error} onRetry={reload} />}

          {hasQuery && status === 'success' && results.length === 0 && (
            <EmptyState
              icon="gate"
              title={`No member matches “${debouncedQuery}”`}
              description="Check the ID, or register this person now — the ID you typed will be carried into the form."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <ButtonLink to={`/members?add=1&code=${encodeURIComponent(debouncedQuery)}`} icon="plus">
                    Register new member
                  </ButtonLink>
                  <Button variant="secondary" onClick={() => setQuery('')}>
                    Clear search
                  </Button>
                </div>
              }
            />
          )}

          {hasQuery && status === 'success' && results.length > 0 && (
            <div className="space-y-3">
              {results.map((view) => (
                <MemberResultCard key={view.member.id} view={view} />
              ))}
              {results.length > 1 && (
                <p className="pt-1 text-[11px] text-zinc-500">
                  Showing {results.length} matches. Type the full Member ID for an exact match.
                </p>
              )}
            </div>
          )}
        </CardBody>
      </Card>

      <div className="grid gap-3 sm:grid-cols-3">
        {['active', 'expiring', 'expired'].map((key) => {
          const meta = statusMeta(key);
          const verdict = verdictFor(key);
          return (
            <div key={key} className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-zinc-200">{meta.label}</span>
                <span className={`h-2.5 w-2.5 rounded-full ${verdict.accent}`} aria-hidden="true" />
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{meta.description}</p>
            </div>
          );
        })}
      </div>

      <Alert tone="info" title="Nothing is recorded by a lookup">
        Searching is read-only: it never changes a membership or a payment. Subscriptions, renewals and receipts
        arrive in Phase 4.
      </Alert>

      <p className="text-center text-[11px] text-zinc-600">
        Looking for the full list?{' '}
        <Link to="/members" className="font-semibold text-lime-300 hover:text-lime-200">
          Open the member register
        </Link>
        .
      </p>
    </div>
  );
}
