import { forwardRef, useId, useState } from 'react';
import { Icon } from './Icons.jsx';

const CONTROL =
  'w-full rounded-xl border bg-zinc-950/70 px-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 ' +
  'transition-colors disabled:cursor-not-allowed disabled:opacity-60';

/**
 * Label + control + hint/error. The error is wired with aria-describedby and
 * aria-invalid so screen readers announce it.
 */
export function Field({ label, htmlFor, hint, error, required, className = '', children }) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      {label && (
        <label htmlFor={htmlFor} className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">
          {label}
          {required && <span className="text-lime-400" aria-hidden="true">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="flex items-start gap-1.5 text-xs text-red-300">
          <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={`${htmlFor}-hint`} className="text-xs text-zinc-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef(function Input({ className = '', error = false, ...rest }, ref) {
  return (
    <input
      ref={ref}
      aria-invalid={error || undefined}
      className={`${CONTROL} h-10 ${
        error ? 'border-red-500/70 focus:border-red-400' : 'border-zinc-700 focus:border-lime-400'
      } ${className}`}
      {...rest}
    />
  );
});

export const Select = forwardRef(function Select({ className = '', error = false, children, ...rest }, ref) {
  return (
    <div className="relative">
      <select
        ref={ref}
        aria-invalid={error || undefined}
        className={`${CONTROL} h-10 appearance-none pr-9 ${
          error ? 'border-red-500/70 focus:border-red-400' : 'border-zinc-700 focus:border-lime-400'
        } ${className}`}
        {...rest}
      >
        {children}
      </select>
      <Icon
        name="chevronRight"
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 rotate-90 text-zinc-500"
      />
    </div>
  );
});

export const Textarea = forwardRef(function Textarea({ className = '', rows = 3, error = false, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={error || undefined}
      className={`${CONTROL} py-2.5 ${
        error ? 'border-red-500/70 focus:border-red-400' : 'border-zinc-700 focus:border-lime-400'
      } ${className}`}
      {...rest}
    />
  );
});

/**
 * Search input with a leading icon and an optional clear button.
 */
export function SearchInput({ value, onChange, placeholder = 'Search…', label = 'Search', className = '', autoFocus }) {
  const id = useId();
  return (
    <div className={`relative ${className}`}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
      <input
        id={id}
        type="search"
        value={value}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={`${CONTROL} h-11 border-zinc-700 pl-9 pr-9 focus:border-lime-400 [&::-webkit-search-cancel-button]:hidden`}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
          aria-label="Clear search"
        >
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

/** Password field with a reveal toggle. */
export function PasswordInput({ id, value, onChange, error, autoComplete = 'current-password', ...rest }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        autoComplete={autoComplete}
        aria-invalid={error || undefined}
        className={`${CONTROL} h-11 border-zinc-700 px-3.5 pr-11 focus:border-lime-400`}
        {...rest}
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
      >
        <Icon name={visible ? 'eyeOff' : 'eye'} className="h-4 w-4" />
      </button>
    </div>
  );
}
