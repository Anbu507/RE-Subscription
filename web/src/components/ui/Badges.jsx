import { Icon } from './Icons.jsx';

const TONES = {
  positive: 'border-lime-400/30 bg-lime-400/10 text-lime-200',
  attention: 'border-orange-500/30 bg-orange-500/10 text-orange-200',
  danger: 'border-red-500/30 bg-red-500/10 text-red-200',
  neutral: 'border-zinc-700 bg-zinc-800/70 text-zinc-300',
  info: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
};

const DOT_TONES = {
  positive: 'bg-lime-400',
  attention: 'bg-orange-400',
  danger: 'bg-red-400',
  neutral: 'bg-zinc-500',
  info: 'bg-sky-400',
};

/** Compact status pill with a dot, used in tables and cards. */
export function StatusBadge({ tone = 'neutral', children, dot = true, className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${TONES[tone]} ${className}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOT_TONES[tone]}`} aria-hidden="true" />}
      {children}
    </span>
  );
}

/**
 * Marks a capability that belongs to a later phase. Used instead of rendering a
 * fake number or a dead button with no explanation.
 */
export function PhaseBadge({ phase = 4, className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400 ${className}`}
    >
      <Icon name="clock" className="h-3 w-3" />
      Phase {phase}
    </span>
  );
}

/** Neutral chip for metadata (dues, plan codes, counts). */
export function Chip({ children, className = '', tone = 'neutral' }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${TONES[tone]} ${className}`}>
      {children}
    </span>
  );
}

/** Avatar with initials — no photo pipeline yet. */
export function Avatar({ initials, className = '' }) {
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-xl bg-zinc-800 text-xs font-black text-lime-300 ${className}`}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}
