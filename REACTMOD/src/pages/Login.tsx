import { Briefcase, GraduationCap, Shield, User } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { homePathFor, useAuth, type Role } from '../lib/auth';
import { AuthShell, authButton, authInput } from './AuthShell';

const ROLES: { role: Role; label: string; icon: typeof User }[] = [
  { role: 'patient', label: 'Patient', icon: User },
  { role: 'student', label: 'Student', icon: GraduationCap },
  { role: 'professional', label: 'Professional', icon: Briefcase },
  { role: 'admin', label: 'Admin', icon: Shield },
];

export default function Login() {
  const { mode, signInDemo, signIn, resetPassword } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('patient');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function onDemo(e: FormEvent) {
    e.preventDefault();
    const user = signInDemo(role, email);
    navigate(from ?? homePathFor(user.role), { replace: true });
  }

  async function onLive(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    const err = await signIn(email.trim(), password);
    setBusy(false);
    if (err) return setError(err === 'Invalid login credentials' ? 'Email or password is incorrect.' : err);
    navigate(from ?? '/app', { replace: true });
  }

  async function onForgot() {
    if (!email.trim()) return setError('Enter your email first, then click "Forgot password?".');
    setBusy(true); setError(null);
    const err = await resetPassword(email.trim());
    setBusy(false);
    // Same message whether or not the account exists (don't reveal who has an account).
    if (err) setError(err);
    else setNotice('If an account exists for that email, a reset link is on its way.');
  }

  return (
    <AuthShell title="Welcome back">
      {mode === 'demo' ? (
        <form onSubmit={onDemo} className="space-y-6">
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            Demo mode: pick a portal to explore. No password is needed and nothing is saved to a server.
          </p>
          <div>
            <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-700">Email (optional)</label>
            <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className={authInput} />
          </div>
          <fieldset>
            <legend className="mb-3 text-sm font-medium text-slate-700">Sign in as</legend>
            <div className="grid grid-cols-2 gap-3">
              {ROLES.map(({ role: r, label, icon: Icon }) => (
                <label key={r} className={`cursor-pointer rounded-xl border p-3 text-center text-xs font-semibold transition ${role === r ? 'border-medical-500 bg-medical-50 text-medical-700' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}>
                  <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="sr-only" />
                  <Icon className="mx-auto mb-1.5 h-5 w-5" aria-hidden /> {label}
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className={authButton}>Enter portal</button>
        </form>
      ) : (
        <form onSubmit={onLive} className="space-y-5">
          <div>
            <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-700">Email</label>
            <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={authInput} />
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="password" className="block text-sm font-medium text-slate-700">Password</label>
              <button type="button" onClick={() => void onForgot()} className="text-xs font-semibold text-medical-600 hover:text-medical-800">Forgot password?</button>
            </div>
            <input id="password" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={authInput} />
          </div>
          {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}
          <button type="submit" disabled={busy} className={authButton}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      )}
      <p className="mt-8 text-center text-sm text-slate-600">
        No account? <Link to="/signup" className="font-semibold text-medical-600 hover:text-medical-800">Create one</Link>
      </p>
    </AuthShell>
  );
}
