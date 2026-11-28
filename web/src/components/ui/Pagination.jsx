import { Icon } from './Icons.jsx';

/**
 * Pagination with an explicit position ("Page 2 of 9 · 231 members") — the owner
 * should always know where he is in the register.
 */
export function Pagination({ page, totalPages, total, pageSize, onPageChange, itemLabel = 'members', disabled = false }) {
  if (!total || totalPages <= 1) {
    return (
      <div className="flex items-center justify-between gap-3 px-5 py-3 text-xs text-zinc-500">
        <span>
          {total ? `${total} ${itemLabel}` : `No ${itemLabel}`}
        </span>
      </div>
    );
  }

  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <p className="text-xs text-zinc-500">
        Showing <span className="font-semibold text-zinc-300">{from}–{to}</span> of{' '}
        <span className="font-semibold text-zinc-300">{total}</span> {itemLabel}
      </p>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={disabled || page <= 1}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
          aria-label="Previous page"
        >
          <Icon name="chevronLeft" className="h-3.5 w-3.5" />
          Prev
        </button>
        <span className="px-2 text-xs font-semibold text-zinc-400">
          Page {page} of {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={disabled || page >= totalPages}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
          aria-label="Next page"
        >
          Next
          <Icon name="chevronRight" className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
