import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../ui/Icons.jsx';
import { useAuth } from '../../features/auth/AuthProvider.jsx';
import { NAV_SECTIONS, pageMetaFor } from '../../lib/navigation.js';
import { formatTodayLong, initials } from '../../lib/format.js';

const ROLE_LABEL = { owner: 'Owner', staff: 'Staff' };

function Brand({ compact = false }) {
  return (
    <div className="flex items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-lime-400 text-sm font-black text-zinc-950 shadow-lg shadow-lime-400/10">
        RE
      </span>
      {!compact && (
        <span className="min-w-0">
          <span className="block text-sm font-black uppercase tracking-[0.18em] text-white">RE GYM</span>
          <span className="block text-[11px] font-medium text-zinc-500">Membership Manager</span>
        </span>
      )}
    </div>
  );
}

function NavItems({ onNavigate }) {
  return (
    <nav aria-label="Main" className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
      {NAV_SECTIONS.map((section) => (
        <div key={section.label}>
          <p className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-600">{section.label}</p>
          <ul className="space-y-1">
            {section.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    [
                      'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors',
                      isActive
                        ? 'bg-lime-400 text-zinc-950 shadow-sm shadow-lime-400/20'
                        : 'text-zinc-400 hover:bg-zinc-800/70 hover:text-white',
                    ].join(' ')
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon name={item.icon} className={`h-[18px] w-[18px] ${isActive ? 'text-zinc-950' : 'text-zinc-500 group-hover:text-zinc-300'}`} />
                      <span className="flex-1 truncate">{item.label}</span>
                      {item.phase && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                            isActive ? 'bg-zinc-950/15 text-zinc-900' : 'bg-zinc-800 text-zinc-500'
                          }`}
                        >
                          P{item.phase}
                        </span>
                      )}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function SidebarFooter() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const handleLogout = async () => {
    setBusy(true);
    await logout();
    setBusy(false);
    navigate('/login', { replace: true });
  };

  return (
    <div className="border-t border-zinc-800/80 p-3">
      <div className="flex items-center gap-3 rounded-xl bg-zinc-900/80 px-3 py-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-zinc-800 text-xs font-black text-lime-300">
          {initials(user?.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-white">{user?.name}</span>
          <span className="block text-[11px] text-zinc-500">{ROLE_LABEL[user?.role] ?? user?.role}</span>
        </span>
        <button
          type="button"
          onClick={handleLogout}
          disabled={busy}
          className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-800 hover:text-red-300 disabled:opacity-50"
          aria-label="Sign out"
          title="Sign out"
        >
          <Icon name="logout" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!containerRef.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-left hover:bg-zinc-800"
      >
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-zinc-800 text-[11px] font-black text-lime-300">
          {initials(user?.name)}
        </span>
        <span className="hidden min-w-0 sm:block">
          <span className="block max-w-[9rem] truncate text-xs font-semibold text-white">{user?.name}</span>
          <span className="block text-[10px] text-zinc-500">{ROLE_LABEL[user?.role] ?? user?.role}</span>
        </span>
        <Icon name="chevronRight" className={`h-3.5 w-3.5 rotate-90 text-zinc-500 transition-transform ${open ? '-rotate-90' : ''}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="animate-rise absolute right-0 z-40 mt-2 w-60 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 shadow-2xl"
        >
          <div className="border-b border-zinc-800 px-3.5 py-3">
            <p className="truncate text-sm font-semibold text-white">{user?.name}</p>
            <p className="truncate text-[11px] text-zinc-500">{user?.email}</p>
            <p className="mt-1 inline-flex rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-lime-300">
              {ROLE_LABEL[user?.role] ?? user?.role}
            </p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={async () => {
              setOpen(false);
              await logout();
              navigate('/login', { replace: true });
            }}
            className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-300 hover:bg-zinc-800 hover:text-white"
          >
            <Icon name="logout" className="h-4 w-4" />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The application frame: fixed sidebar on desktop, slide-over on mobile, one
 * consistent top bar, and a single scrollable content column.
 */
export function AppShell() {
  const location = useLocation();
  const meta = pageMetaFor(location.pathname);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Close the drawer on navigation and lock scrolling while it is open.
  useEffect(() => setMobileOpen(false), [location.pathname]);
  useEffect(() => {
    document.body.style.overflow = mobileOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileOpen]);

  const isDetailPage = /^\/members\/\d+/.test(location.pathname);

  return (
    <div className="min-h-screen bg-zinc-950">
      <a
        href="#main-content"
        className="sr-only-focusable absolute left-4 top-4 z-[70] rounded-lg bg-lime-400 px-3 py-2 text-xs font-bold text-zinc-950"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-zinc-800/80 bg-zinc-950/95 lg:flex">
        <div className="border-b border-zinc-800/80 px-4 py-4">
          <Brand />
        </div>
        <NavItems />
        <SidebarFooter />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 h-full w-full bg-black/70 backdrop-blur-sm"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
          />
          <div className="animate-rise absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-zinc-800 bg-zinc-950">
            <div className="flex items-center justify-between border-b border-zinc-800/80 px-4 py-4">
              <Brand />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                aria-label="Close navigation"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
            <NavItems onNavigate={() => setMobileOpen(false)} />
            <SidebarFooter />
          </div>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-300 hover:bg-zinc-800 lg:hidden"
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
            >
              <Icon name="menu" className="h-4 w-4" />
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                {isDetailPage && (
                  <NavLink
                    to="/members"
                    className="hidden items-center gap-1 rounded-lg px-1.5 py-0.5 text-xs font-semibold text-zinc-500 hover:text-lime-300 sm:flex"
                  >
                    <Icon name="chevronLeft" className="h-3.5 w-3.5" />
                    Members
                  </NavLink>
                )}
                <h1 className="truncate text-sm font-bold tracking-tight text-white sm:text-base">
                  {isDetailPage ? 'Member profile' : (meta?.title ?? 'RE GYM')}
                </h1>
              </div>
              <p className="hidden truncate text-[11px] text-zinc-500 sm:block">{meta?.description ?? 'Membership manager'}</p>
            </div>

            <div className="hidden items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 md:flex">
              <Icon name="calendar" className="h-3.5 w-3.5 text-zinc-500" />
              <span className="text-[11px] font-semibold text-zinc-300">{formatTodayLong()}</span>
            </div>

            <UserMenu />
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
