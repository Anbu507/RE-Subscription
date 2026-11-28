import { forwardRef } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from './Icons.jsx';

const BASE =
  'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors ' +
  'disabled:cursor-not-allowed disabled:opacity-50 select-none whitespace-nowrap';

const VARIANTS = {
  primary: 'bg-lime-400 text-zinc-950 hover:bg-lime-300 active:bg-lime-500',
  secondary: 'bg-zinc-800 text-zinc-100 border border-zinc-700 hover:bg-zinc-700 active:bg-zinc-800',
  subtle: 'bg-zinc-900 text-zinc-200 border border-zinc-800 hover:bg-zinc-800',
  ghost: 'text-zinc-300 hover:bg-zinc-800/70 hover:text-white',
  danger: 'bg-red-950/70 text-red-200 border border-red-900/70 hover:bg-red-900/60 hover:text-red-100',
  dangerSolid: 'bg-red-500 text-white hover:bg-red-400',
};

const SIZES = {
  sm: 'h-9 px-3 text-xs',
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-5 text-sm',
  icon: 'h-9 w-9',
};

function content({ icon, iconRight, loading, children }) {
  return (
    <>
      {loading ? (
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent opacity-70"
        />
      ) : (
        icon && <Icon name={icon} className="h-4 w-4" />
      )}
      {children}
      {!loading && iconRight && <Icon name={iconRight} className="h-4 w-4" />}
    </>
  );
}

/**
 * @param {object} props
 * @param {keyof typeof VARIANTS} [props.variant]
 * @param {keyof typeof SIZES} [props.size]
 * @param {string} [props.icon]
 * @param {string} [props.iconRight]
 * @param {boolean} [props.loading]
 */
export const Button = forwardRef(function Button(
  { variant = 'primary', size = 'md', icon, iconRight, loading = false, className = '', children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      aria-busy={loading || undefined}
      disabled={rest.disabled || loading}
      {...rest}
    >
      {content({ icon, iconRight, loading, children })}
    </button>
  );
});

/** Same visual language, but a real link (navigation, not an action). */
export function ButtonLink({ to, variant = 'primary', size = 'md', icon, iconRight, className = '', children, ...rest }) {
  return (
    <Link to={to} className={`${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`} {...rest}>
      {content({ icon, iconRight, children })}
    </Link>
  );
}
