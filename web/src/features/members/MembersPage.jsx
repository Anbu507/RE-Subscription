import { useCallback, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { membersApi } from './api.js';
import { MemberFormModal } from './MemberFormModal.jsx';
import { ArchiveMemberDialog } from './ArchiveMemberDialog.jsx';
import { ReceiptDialog } from '../../components/ui/ReceiptDialog.jsx';
import { useAsync, useDebounced } from '../../hooks/useAsync.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { SearchInput, Select } from '../../components/ui/Form.jsx';
import { Card, CardBody } from '../../components/ui/Surface.jsx';
import { EmptyState, ErrorState, SkeletonTable } from '../../components/ui/Feedback.jsx';
import { StatusBadge } from '../../components/ui/Badges.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { daysRemainingLabel, formatCount, formatDate, formatINR, initials, statusMeta } from '../../lib/format.js';

const STATUS_OPTIONS = [
  { value: 'active', label: 'Active records' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All records' },
];

const EXPIRY_OPTIONS = [
  { value: 'any', label: 'Any membership' },
  { value: 'active', label: 'Valid membership' },
  { value: 'expiring', label: 'Expiring soon' },
  { value: 'expired', label: 'Expired' },
  { value: 'no_plan', label: 'No plan' },
];

const SORT_OPTIONS = [
  { value: 'code', label: 'Member ID' },
  { value: 'name', label: 'Name' },
  { value: 'joined', label: 'Newest join date' },
  { value: 'expiry', label: 'Membership expiry' },
];

function MemberRowActions({ view, canEdit, canArchive, onEdit, onArchive, onRestore }) {
  const archived = view.flags?.archived;
  return (
    <div className="flex items-center justify-end gap-1">
      <Link
        to={`/members/${view.member.id}`}
        className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
        aria-label={`Open profile for ${view.member.name}`}
        title="Open profile"
      >
        <Icon name="external" className="h-4 w-4" />
      </Link>
      {canEdit && (
        <button
          type="button"
          onClick={() => onEdit(view)}
          className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-lime-300"
          aria-label={`Edit ${view.member.name}`}
          title="Edit member"
        >
          <Icon name="edit" className="h-4 w-4" />
        </button>
      )}
      {canArchive &&
        (archived ? (
          <button
            type="button"
            onClick={() => onRestore(view)}
            className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-lime-300"
            aria-label={`Restore ${view.member.name}`}
            title="Restore member"
          >
            <Icon name="restore" className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onArchive(view)}
            className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-red-300"
            aria-label={`Archive ${view.member.name}`}
            title="Archive member"
          >
            <Icon name="archive" className="h-4 w-4" />
          </button>
        ))}
    </div>
  );
}

function MemberRow({ view, ...actions }) {
  const meta = statusMeta(view.status);
  return (
    <tr data-testid="member-row" data-code={view.member.member_code} className="transition-colors hover:bg-zinc-800/30">
      <td className="px-5 py-3">
        <Link to={`/members/${view.member.id}`} className="group flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-zinc-800 text-[11px] font-black text-lime-300">
            {initials(view.member.name)}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-white group-hover:text-lime-300">
              {view.member.name}
            </span>
            <span className="block font-mono text-[11px] text-zinc-500">#{view.member.member_code}</span>
          </span>
        </Link>
      </td>
      <td className="px-5 py-3 text-sm text-zinc-300">{view.member.mobile ?? '—'}</td>
      <td className="px-5 py-3">
        <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
        {view.days_remaining !== null && (
          <p className="mt-1 text-[11px] text-zinc-500">{daysRemainingLabel(view.days_remaining)}</p>
        )}
        {view.flags?.archived && <p className="mt-1 text-[11px] text-zinc-500">Archived</p>}
      </td>
      <td className="px-5 py-3 text-sm text-zinc-300">{view.subscription?.plan_name ?? '—'}</td>
      <td className="px-5 py-3 text-sm text-zinc-300">
        {view.subscription ? formatDate(view.subscription.end_date) : '—'}
      </td>
      <td className="px-5 py-3 text-sm">
        {view.outstanding_paise > 0 ? (
          <span className="font-semibold text-orange-300">{formatINR(view.outstanding_paise)}</span>
        ) : (
          <span className="text-zinc-600">—</span>
        )}
      </td>
      <td className="px-2 py-3">
        <MemberRowActions view={view} {...actions} />
      </td>
    </tr>
  );
}

function MemberCard({ view, ...actions }) {
  const meta = statusMeta(view.status);
  return (
    <li data-testid="member-card" data-code={view.member.member_code} className="px-4 py-3">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-zinc-800 text-xs font-black text-lime-300">
          {initials(view.member.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Link to={`/members/${view.member.id}`} className="block truncate text-sm font-bold text-white">
                {view.member.name}
              </Link>
              <p className="font-mono text-[11px] text-zinc-500">
                #{view.member.member_code} · {view.member.mobile ?? 'no mobile'}
              </p>
            </div>
            <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
            <span>{view.subscription?.plan_name ?? 'No plan'}</span>
            <span aria-hidden="true">·</span>
            <span>
              {view.subscription ? `until ${formatDate(view.subscription.end_date)}` : 'no expiry'}
            </span>
            {view.days_remaining !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{daysRemainingLabel(view.days_remaining)}</span>
              </>
            )}
            {view.outstanding_paise > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-orange-300">Dues {formatINR(view.outstanding_paise)}</span>
              </>
            )}
          </div>

          <div className="mt-2 flex items-center justify-end gap-1 border-t border-zinc-800/60 pt-2">
            <MemberRowActions view={view} {...actions} />
          </div>
        </div>
      </div>
    </li>
  );
}

/**
 * The member register.
 *
 * State lives in the URL for the entry point (`?add=1&code=…` from the gate) and in
 * component state for filters — search is debounced so typing does not hammer the
 * API, and every list request is abortable.
 */
export function MembersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { can } = useAuth();
  const toast = useToast();

  const [query, setQuery] = useState(searchParams.get('q') ?? '');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') ?? 'active');
  const [expiryFilter, setExpiryFilter] = useState('any');
  const [sort, setSort] = useState('code');
  const [page, setPage] = useState(1);

  const [formOpen, setFormOpen] = useState(searchParams.get('add') === '1');
  const [editing, setEditing] = useState(null);
  const [archiving, setArchiving] = useState(null);
  const [initialCode, setInitialCode] = useState(searchParams.get('code') ?? '');
  const [receipt, setReceipt] = useState(null);

  const debouncedQuery = useDebounced(query.trim(), 300);

  const { data, status, error, reload } = useAsync(
    (signal) =>
      membersApi.list({
        q: debouncedQuery || undefined,
        status: statusFilter,
        expiry: expiryFilter,
        sort,
        page,
        page_size: 25,
      }),
    [debouncedQuery, statusFilter, expiryFilter, sort, page],
  );

  const rows = data?.data ?? [];
  const meta = data?.meta;
  const canEdit = can('members.write');
  const canArchive = can('members.archive');

  const closeForm = useCallback(() => {
    setFormOpen(false);
    setEditing(null);
    setInitialCode('');
    if (searchParams.get('add')) {
      searchParams.delete('add');
      searchParams.delete('code');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const openAdd = () => {
    setEditing(null);
    setInitialCode('');
    setFormOpen(true);
  };

  const handleRestore = async (view) => {
    try {
      await membersApi.restore(view.member.id);
      toast.success('Member restored', `${view.member.name} is back in the register.`);
      reload();
    } catch (apiError) {
      toast.error('Could not restore member', apiError.message);
    }
  };

  const resetFilters = () => {
    setQuery('');
    setStatusFilter('active');
    setExpiryFilter('any');
    setSort('code');
    setPage(1);
  };

  const hasFilters = query.trim() !== '' || expiryFilter !== 'any' || statusFilter !== 'active';
  const emptyVariant = hasFilters ? 'no-match' : statusFilter === 'archived' ? 'no-archived' : 'no-members';

  const rowActions = {
    canEdit,
    canArchive,
    onEdit: (view) => {
      setEditing(view);
      setFormOpen(true);
    },
    onArchive: (view) => setArchiving(view),
    onRestore: handleRestore,
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">Member register</h2>
          <p className="mt-1 text-sm text-zinc-400">
            {meta ? `${formatCount(meta.total)} ${statusFilter === 'archived' ? 'archived' : 'members'} matching the current view` : 'Loading the register…'}
          </p>
        </div>
        {canEdit && (
          <Button icon="plus" onClick={openAdd} data-testid="add-member-button">
            Add member
          </Button>
        )}
      </div>

      <Card>
        <div className="border-b border-zinc-800/80 px-4 py-3 sm:px-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <SearchInput
              value={query}
              onChange={(value) => {
                setQuery(value);
                setPage(1);
              }}
              placeholder="Search by Member ID, name or mobile…"
              label="Search members"
              className="lg:max-w-sm lg:flex-1"
            />

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:ml-auto lg:flex lg:items-center">
              <label className="sr-only" htmlFor="filter-status">
                Record status
              </label>
              <Select
                id="filter-status"
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value);
                  setPage(1);
                }}
                className="h-9 text-xs"
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>

              <label className="sr-only" htmlFor="filter-expiry">
                Membership filter
              </label>
              <Select
                id="filter-expiry"
                value={expiryFilter}
                onChange={(event) => {
                  setExpiryFilter(event.target.value);
                  setPage(1);
                }}
                className="h-9 text-xs"
              >
                {EXPIRY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>

              <label className="sr-only" htmlFor="filter-sort">
                Sort by
              </label>
              <Select
                id="filter-sort"
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value);
                  setPage(1);
                }}
                className="h-9 text-xs"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </div>

        {status === 'loading' && <SkeletonTable rows={6} columns={6} />}

        {status === 'error' && <ErrorState error={error} onRetry={reload} />}

        {status === 'success' && rows.length === 0 && (
          <EmptyState
            icon={emptyVariant === 'no-match' ? 'search' : emptyVariant === 'no-archived' ? 'archive' : 'users'}
            title={
              emptyVariant === 'no-match'
                ? 'No members match these filters'
                : emptyVariant === 'no-archived'
                  ? 'No archived members'
                  : 'The register is empty'
            }
            description={
              emptyVariant === 'no-match'
                ? 'Try a different search, or clear the filters to see everyone.'
                : emptyVariant === 'no-archived'
                  ? 'Members you archive will appear here, with their history intact.'
                  : 'Register the first member — it takes about twenty seconds.'
            }
            action={
              emptyVariant === 'no-match' ? (
                <Button variant="secondary" onClick={resetFilters} icon="refresh">
                  Clear filters
                </Button>
              ) : canEdit ? (
                <Button onClick={openAdd} icon="plus">
                  Add member
                </Button>
              ) : null
            }
          />
        )}

        {status === 'success' && rows.length > 0 && (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-zinc-800/80 text-[10px] uppercase tracking-wider text-zinc-500">
                    <th scope="col" className="px-5 py-2.5 font-bold">Member</th>
                    <th scope="col" className="px-5 py-2.5 font-bold">Mobile</th>
                    <th scope="col" className="px-5 py-2.5 font-bold">Status</th>
                    <th scope="col" className="px-5 py-2.5 font-bold">Plan</th>
                    <th scope="col" className="px-5 py-2.5 font-bold">Expiry</th>
                    <th scope="col" className="px-5 py-2.5 font-bold">Dues</th>
                    <th scope="col" className="px-2 py-2.5 text-right font-bold">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {rows.map((view) => (
                    <MemberRow key={view.member.id} view={view} {...rowActions} />
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <ul className="divide-y divide-zinc-800/70 md:hidden">
              {rows.map((view) => (
                <MemberCard key={view.member.id} view={view} {...rowActions} />
              ))}
            </ul>

            <div className="border-t border-zinc-800/80">
              <Pagination
                page={meta.page}
                totalPages={meta.total_pages}
                total={meta.total}
                pageSize={meta.page_size}
                onPageChange={setPage}
                disabled={status === 'loading'}
              />
            </div>
          </>
        )}
      </Card>

      <p className="text-center text-[11px] text-zinc-600">
        Every figure on this screen comes from the register. Open a member to see their memberships and payments.
      </p>

      <MemberFormModal
        open={formOpen}
        mode={editing ? 'edit' : 'create'}
        member={editing?.member ?? null}
        initialCode={initialCode}
        onClose={closeForm}
        onSaved={(response) => {
          reload();
          if (response?.membership?.receipt) setReceipt(response.membership.receipt);
        }}
      />

      <ReceiptDialog receipt={receipt} open={Boolean(receipt)} onClose={() => setReceipt(null)} />

      <ArchiveMemberDialog
        open={Boolean(archiving)}
        member={archiving?.member ?? null}
        onClose={() => setArchiving(null)}
        onArchived={() => reload()}
      />
    </div>
  );
}
