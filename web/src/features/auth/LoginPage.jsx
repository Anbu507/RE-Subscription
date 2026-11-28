import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthProvider.jsx';
import { Icon } from '../../components/ui/Icons.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Field, Input, PasswordInput } from '../../components/ui/Form.jsx';
import { Alert } from '../../components/ui/Feedback.jsx';

const HIGHLIGHTS = [
  { icon: 'gate', title: 'Gate lookup', text: 'Type a Member ID and see green, orange or red instantly.' },
  { icon: 'users', title: 'Member register', text: 'Add, edit and archive members without losing history.' },
  { icon: 'shield', title: 'Owner and staff', text: 'Each account sees only what it needs to do its job.' },
];

/**
 * Sign-in. Deliberately plain: one form, one action, no marketing noise — this is
 * the screen the gym owner opens every morning on a phone.
 */
export function LoginPage() {
  const { login, isAuthenticated, status } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const from = location.state?.from ?? '/';

  if (isAuthenticated && status === 'authenticated') {
    return <Navigate to={from} replace />;
  }

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate(from, { replace: true });
    } catch (apiError) {
      const messages = {
        INVALID_CREDENTIALS: 'Email or password is incorrect. Check both and try again.',
        ACCOUNT_LOCKED: 'Too many failed attempts. Wait 15 minutes and try again.',
        ACCOUNT_DISABLED: 'This account has been disabled. Ask the gym owner.',
        RATE_LIMITED: 'Too many attempts from this device. Wait a minute and try again.',
        NETWORK: 'Cannot reach the server. Check your connection and try again.',
      };
      setError({
        message: messages[apiError.code] ?? apiError.message,
        fields: apiError.fields,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-zinc-950 lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel */}
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-zinc-800/70 bg-zinc-900/40 p-10 lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-lime-400/10 blur-3xl"
        />
        <div className="relative flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-lime-400 text-sm font-black text-zinc-950">RE</span>
          <span>
            <span className="block text-sm font-black uppercase tracking-[0.2em] text-white">RE GYM</span>
            <span className="block text-[11px] text-zinc-500">Membership Manager</span>
          </span>
        </div>

        <div className="relative max-w-md space-y-6">
          <h1 className="text-3xl font-black leading-tight tracking-tight text-white">
            The register, without the paper.
          </h1>
          <p className="text-sm leading-relaxed text-zinc-400">
            Members, memberships and renewals in one place — accurate, searchable, and available at the counter in
            seconds.
          </p>
          <ul className="space-y-4">
            {HIGHLIGHTS.map((item) => (
              <li key={item.title} className="flex gap-3">
                <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-zinc-900 text-lime-300">
                  <Icon name={item.icon} className="h-4 w-4" />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-white">{item.title}</span>
                  <span className="block text-xs leading-relaxed text-zinc-500">{item.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-[11px] text-zinc-600">
          Membership data is private to this gym. Never share your password.
        </p>
      </div>

      {/* Form panel */}
      <div className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-lime-400 text-xs font-black text-zinc-950">RE</span>
            <span className="text-sm font-black uppercase tracking-[0.18em] text-white">RE GYM</span>
          </div>

          <h2 className="text-2xl font-black tracking-tight text-white">Sign in</h2>
          <p className="mt-1 text-sm text-zinc-400">Use the account the gym owner created for you.</p>

          <form onSubmit={handleSubmit} className="mt-7 space-y-4" noValidate>
            {error && (
              <Alert tone="danger" title="Could not sign in">
                <p>{error.message}</p>
                {error.fields?.email && <p className="mt-1">{error.fields.email}</p>}
              </Alert>
            )}

            <Field label="Email" htmlFor="login-email" error={error?.fields?.email}>
              <Input
                id="login-email"
                name="email"
                type="email"
                autoComplete="username"
                inputMode="email"
                placeholder="you@regym.local"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                error={Boolean(error?.fields?.email)}
                required
                data-autofocus
              />
            </Field>

            <Field label="Password" htmlFor="login-password" error={error?.fields?.password}>
              <PasswordInput
                id="login-password"
                name="password"
                placeholder="Your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                error={Boolean(error?.fields?.password)}
                required
              />
            </Field>

            <Button type="submit" size="lg" className="w-full" loading={submitting} disabled={!email || !password}>
              {submitting ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>

          <p className="mt-6 flex items-start gap-2 text-[11px] leading-relaxed text-zinc-500">
            <Icon name="lock" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Sessions expire automatically after a period of inactivity. Sign out on shared phones.
          </p>
        </div>
      </div>
    </div>
  );
}
