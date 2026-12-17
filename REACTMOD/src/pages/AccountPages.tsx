import { Clock, KeyRound, ServerCrash, XCircle } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { homePathFor, useAuth } from '../lib/auth';
import { AuthShell, authButton, authInput } from './AuthShell';

/** /app: send a signed-in user to the right portal. */
export function AppHome() {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">Loading your account…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.verification === 'pending' || user.verification === 'rejected') return <Navigate to="/pending" replace />;
  return <Navigate to={homePathFor(user.role)} replace />;
}

export function PendingVerification() {
  const { user, loading, signOut, refreshProfile } = useAuth();
  const navigate = useNavigate();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.verification !== 'pending' && user.verification !== 'rejected') return <Navigate to="/app" replace />;
  const rejected = user.verification === 'rejected';
  return (
    <AuthShell title={rejected ? 'Verification not approved' : 'Verification pending'}>
      <div className="space-y-4 text-center">
        {rejected ? <XCircle className="mx-auto h-10 w-10 text-red-500" /> : <Clock className="mx-auto h-10 w-10 text-amber-500" />}
        <p className="text-sm text-slate-600">
          {rejected
            ? 'An admin could not verify your professional details. Contact support if you think this is a mistake.'
            : `Thanks, ${user.name.split(' ')[0]}. An AetherMed admin is checking your professional licence. You'll get access to clinical tools once it's approved.`}
        </p>
        <div className="flex justify-center gap-3">
          <button onClick={() => void refreshProfile()} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold">Check again</button>
          <button onClick={() => void signOut().then(() => navigate('/'))} className="rounded-xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white dark:bg-medical-600">Sign out</button>
        </div>
      </div>
    </AuthShell>
  );
}

/** /reset-password: landed here from the emailed link (Supabase puts a recovery session in the URL). */
export function ResetPassword() {
  const { user, loading, updatePassword } = useAuth();
  const navigate = useNavigate();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pw.length < 12) return setError('Use at least 12 characters.');
    if (pw !== pw2) return setError('Passwords do not match.');
    setBusy(true);
    const err = await updatePassword(pw);
    setBusy(false);
    if (err) return setError(err);
    navigate('/app', { replace: true });
  }

  return (
    <AuthShell title="Choose a new password">
      {loading ? (
        <p className="text-center text-sm text-slate-500">Checking your link…</p>
      ) : !user ? (
        <p className="text-center text-sm text-slate-600">This link has expired or was already used. <Link to="/login" className="font-semibold text-medical-600">Request a new one</Link>.</p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <KeyRound className="mx-auto h-8 w-8 text-medical-600" />
          <input aria-label="New password" type="password" autoComplete="new-password" placeholder="New password (12+ characters)" value={pw} onChange={(e) => setPw(e.target.value)} className={authInput} />
          <input aria-label="Confirm new password" type="password" autoComplete="new-password" placeholder="Confirm new password" value={pw2} onChange={(e) => setPw2(e.target.value)} className={authInput} />
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <button type="submit" disabled={busy} className={authButton}>{busy ? 'Saving…' : 'Save password'}</button>
        </form>
      )}
    </AuthShell>
  );
}

/** Shown for every route when VITE_DEMO_MODE=false but the Supabase keys are missing. */
export function Misconfigured() {
  return (
    <AuthShell title="Setup incomplete">
      <div className="space-y-3 text-sm text-slate-600">
        <ServerCrash className="mx-auto h-10 w-10 text-red-500" />
        <p>Production mode is on (<code>VITE_DEMO_MODE=false</code>) but these environment variables are missing:</p>
        <ul className="list-disc pl-5 font-mono text-xs"><li>VITE_SUPABASE_URL</li><li>VITE_SUPABASE_ANON_KEY</li></ul>
        <p>Add them in your hosting settings (Vercel → Settings → Environment Variables) and redeploy. To run the demo instead, set <code>VITE_DEMO_MODE=true</code>.</p>
      </div>
    </AuthShell>
  );
}
