import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icons.jsx';
import { useNow } from '../../hooks/useAsync.js';

const ToastContext = createContext(null);

const TONES = {
  success: { box: 'border-lime-400/30 bg-zinc-900', icon: 'check', iconBox: 'bg-lime-400/15 text-lime-300', role: 'status' },
  error: { box: 'border-red-500/40 bg-zinc-900', icon: 'alert', iconBox: 'bg-red-500/15 text-red-300', role: 'alert' },
  info: { box: 'border-zinc-700 bg-zinc-900', icon: 'info', iconBox: 'bg-zinc-700/40 text-zinc-200', role: 'status' },
  warning: { box: 'border-orange-500/40 bg-zinc-900', icon: 'alert', iconBox: 'bg-orange-500/15 text-orange-300', role: 'status' },
};

const DURATION = 5000;

/**
 * Transient feedback for every operation: the brief asks for clear confirmation
 * after each action, and the gym counter needs it (no silent saves).
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const counter = useRef(0);
  const now = useNow(1000);

  const dismiss = useCallback((id) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    ({ tone = 'info', title, message, duration = DURATION }) => {
      counter.current += 1;
      const id = `toast-${counter.current}`;
      setToasts((current) => [...current.slice(-3), { id, tone, title, message, createdAt: Date.now(), duration }]);
      return id;
    },
    [],
  );

  const api = useMemo(
    () => ({
      push,
      dismiss,
      success: (title, message) => push({ tone: 'success', title, message }),
      error: (title, message) => push({ tone: 'error', title, message, duration: 7000 }),
      info: (title, message) => push({ tone: 'info', title, message }),
      warning: (title, message) => push({ tone: 'warning', title, message, duration: 7000 }),
    }),
    [push, dismiss],
  );

  // Expiry is handled by comparing timestamps so a re-render cannot reset a timer.
  useEffect(() => {
    if (toasts.length === 0) return undefined;
    const timer = setInterval(() => {
      const cutoff = Date.now();
      setToasts((current) =>
        current.filter((toast) => (toast.duration === 0 ? true : cutoff - toast.createdAt < toast.duration)),
      );
    }, 500);
    return () => clearInterval(timer);
  }, [toasts.length, now]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end sm:p-6">
        {toasts.map((toast) => {
          const tone = TONES[toast.tone] ?? TONES.info;
          return (
            <div
              key={toast.id}
              role={tone.role}
              data-testid="toast"
              data-tone={toast.tone}
              aria-live={tone.role === 'alert' ? 'assertive' : 'polite'}
              className={`animate-rise pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border px-4 py-3 shadow-2xl backdrop-blur ${tone.box}`}
            >
              <span className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg ${tone.iconBox}`}>
                <Icon name={tone.icon} className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                {toast.title && <p className="text-sm font-bold text-white">{toast.title}</p>}
                {toast.message && <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{toast.message}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                aria-label="Dismiss notification"
              >
                <Icon name="close" className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside <ToastProvider>');
  return context;
}
