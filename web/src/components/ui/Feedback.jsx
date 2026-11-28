import { Link } from 'react-router-dom';
import { Icon } from './Icons.jsx';

const TONES = {
  positive: 'border-lime-400/30 bg-lime-400/10 text-lime-200',
  attention: 'border-orange-500/30 bg-orange-500/10 text-orange-200',
  danger: 'border-red-500/30 bg-red-500/10 text-red-200',
  neutral: 'border-zinc-700 bg-zinc-800/70 text-zinc-300',
  info: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
};

/** An empty state that always explains what to do next. */
export function EmptyState({ icon = 'info', title, description, action, actionTo, className = '' }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-3 px-6 py-14 text-center ${className}`}>
      <span className="grid h-12 w-12 place-items-center rounded-2xl border border-zinc-800 bg-zinc-900 text-zinc-500">
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-bold text-zinc-200">{title}</p>
        {description && <p className="mx-auto max-w-sm text-xs leading-relaxed text-zinc-500">{description}</p>}
      </div>
      {action && actionTo && (
        <Link
          to={actionTo}
          className="mt-1 inline-flex items-center gap-2 rounded-xl bg-zinc-800 px-3.5 py-2 text-xs font-bold text-zinc-100 hover:bg-zinc-700"
        >
          {action}
          <Icon name="chevronRight" className="h-3.5 w-3.5" />
        </Link>
      )}
      {action && !actionTo && <div className="mt-1">{action}</div>}
    </div>
  );
}

/** Inline alert for errors and notices. */
export function Alert({ tone = 'danger', title, children, className = '' }) {
  const icons = { danger: 'alert', attention: 'alert', info: 'info', positive: 'check' };
  return (
    <div role="alert" className={`flex gap-3 rounded-xl border px-4 py-3 text-sm ${TONES[tone]} ${className}`}>
      <Icon name={icons[tone] ?? 'info'} className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 space-y-1">
        {title && <p className="font-bold">{title}</p>}
        <div className="text-xs leading-relaxed opacity-90">{children}</div>
      </div>
    </div>
  );
}

/** Loading placeholder with the same rhythm as real content. */
export function Skeleton({ className = '' }) {
  return <div className={`animate-pulse rounded-lg bg-zinc-800/70 ${className}`} aria-hidden="true" />;
}

export function SkeletonTable({ rows = 5, columns = 5 }) {
  return (
    <div className="divide-row" aria-hidden="true" data-testid="table-skeleton">
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div key={rowIndex} className="flex items-center gap-4 px-5 py-4">
          {Array.from({ length: columns }).map((__, columnIndex) => (
            <Skeleton
              key={columnIndex}
              className={`h-4 ${columnIndex === 0 ? 'w-16' : columnIndex === 1 ? 'w-40' : 'w-24'}`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Error state with a retry action — an error must never be a dead end. */
export function ErrorState({ error, onRetry, className = '' }) {
  const message = error?.message ?? 'Something went wrong.';
  return (
    <div className={`flex flex-col items-center gap-3 px-6 py-12 text-center ${className}`} data-testid="error-state">
      <span className="grid h-12 w-12 place-items-center rounded-2xl border border-red-900/60 bg-red-950/40 text-red-300">
        <Icon name="alert" className="h-6 w-6" />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-bold text-zinc-100">Could not load this section</p>
        <p className="mx-auto max-w-sm text-xs leading-relaxed text-zinc-400">{message}</p>
        {error?.requestId && <p className="text-[10px] font-mono text-zinc-600">ref {error.requestId}</p>}
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 inline-flex items-center gap-2 rounded-xl bg-zinc-800 px-3.5 py-2 text-xs font-bold text-zinc-100 hover:bg-zinc-700"
        >
          <Icon name="refresh" className="h-3.5 w-3.5" />
          Try again
        </button>
      )}
    </div>
  );
}

/** Full-panel spinner for route-level loading. */
export function PageLoader({ label = 'Loading' }) {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-zinc-500">
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-700 border-t-lime-400" aria-hidden="true" />
      <p className="text-xs font-semibold uppercase tracking-widest">{label}</p>
    </div>
  );
}
