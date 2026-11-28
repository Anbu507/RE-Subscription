/**
 * Surfaces: cards, section headers and KPI tiles.
 * One shape, one border, one radius — that consistency is what makes the app feel
 * like a product rather than a collection of screens.
 */

export function Card({ className = '', as: Tag = 'section', children, ...rest }) {
  return (
    <Tag className={`rounded-2xl border border-zinc-800 bg-zinc-900/60 shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset] ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

export function CardHeader({ title, description, actions, icon, className = '' }) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800/80 px-5 py-4 ${className}`}>
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-zinc-800/80 text-lime-300">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h2 className="text-sm font-bold tracking-tight text-white">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-zinc-400">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className = '', children }) {
  return <div className={`px-5 py-4 ${className}`}>{children}</div>;
}

export function CardFooter({ className = '', children }) {
  return <div className={`border-t border-zinc-800/80 px-5 py-3 ${className}`}>{children}</div>;
}

/**
 * KPI tile.
 *
 * `muted` marks a figure that cannot be computed yet (no subscriptions in
 * Phase 2): it must not look like a confident zero.
 */
export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
  muted = false,
  as: Tag = 'div',
  ...rest
}) {
  const tones = {
    neutral: 'text-white',
    positive: 'text-lime-300',
    attention: 'text-orange-300',
    danger: 'text-red-300',
  };

  return (
    <Tag
      className={`group relative overflow-hidden rounded-2xl border p-4 transition-colors sm:p-5 ${
        muted ? 'border-zinc-800/70 bg-zinc-900/30' : 'border-zinc-800 bg-zinc-900/70 hover:border-zinc-700'
      }`}
      {...rest}
    >
      <div className="flex items-start justify-between gap-3">
        <p className={`text-[11px] font-semibold uppercase tracking-wider ${muted ? 'text-zinc-500' : 'text-zinc-400'}`}>
          {label}
        </p>
        {icon && (
          <span className={`grid h-7 w-7 place-items-center rounded-lg ${muted ? 'bg-zinc-800/50 text-zinc-600' : 'bg-zinc-800 text-zinc-400'}`}>
            {icon}
          </span>
        )}
      </div>
      <p
        data-testid="stat-value"
        className={`mt-3 text-2xl font-black tabular-nums tracking-tight sm:text-3xl ${muted ? 'text-zinc-600' : tones[tone]}`}
      >
        {value}
      </p>
      {hint && <p className="mt-1 text-xs leading-relaxed text-zinc-500">{hint}</p>}
    </Tag>
  );
}

/** Section heading used between card groups. */
export function SectionTitle({ title, description, actions }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-base font-bold tracking-tight text-white">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-zinc-400">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
