import { Construction, KeyRound } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { APP_MODE } from '../lib/config';
import { useAuth } from '../lib/auth';
import { Badge, Card, PageHeader } from './ui';

/** Production mode shows only pages backed by real data; everything else is honest about it. */
export function DemoOnly({ children, name }: { children: ReactNode; name: string }) {
  if (APP_MODE !== 'live') return <>{children}</>;
  return (
    <Card className="mx-auto mt-10 max-w-lg text-center">
      <Construction className="mx-auto mb-3 h-10 w-10 text-amber-500" />
      <h1 className="text-lg font-bold text-slate-900">{name} is coming soon</h1>
      <p className="mt-2 text-sm text-slate-500">This page is available in the demo but isn't connected to real data yet, so it's hidden in the production app.</p>
    </Card>
  );
}

/** Account page (live): who you are, plus password change. */
export function AccountPage() {
  const { user, updatePassword } = useAuth();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pw.length < 12) return setMsg({ ok: false, text: 'Use at least 12 characters.' });
    if (pw !== pw2) return setMsg({ ok: false, text: 'Passwords do not match.' });
    const err = await updatePassword(pw);
    setMsg(err ? { ok: false, text: err } : { ok: true, text: 'Password updated.' });
    if (!err) { setPw(''); setPw2(''); }
  }

  const input = 'w-full rounded-xl border border-slate-200 bg-surface px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-medical-500';
  return (
    <>
      <PageHeader title="Your account" subtitle="Profile and security." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <p className="text-xl font-bold text-slate-900">{user?.name}</p>
          <p className="text-sm text-slate-500">{user?.email}</p>
          <div className="mt-4 flex gap-2"><Badge tone="blue">{user?.role}</Badge>{user?.verification === 'verified' && <Badge tone="green">verified</Badge>}</div>
          {(user?.role === 'patient' || user?.role === 'student') && (
            <p className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Patient and student features (health dashboard, Aether AI, Learning Hub, Career Match) are coming soon to the production app. You can explore them in the demo.</p>
          )}
        </Card>
        <Card>
          <form onSubmit={onSubmit} className="space-y-3">
            <h2 className="flex items-center gap-2 font-bold text-slate-900"><KeyRound className="h-4 w-4 text-medical-600" /> Change password</h2>
            <input aria-label="New password" type="password" autoComplete="new-password" placeholder="New password (12+ characters)" value={pw} onChange={(e) => setPw(e.target.value)} className={input} />
            <input aria-label="Confirm new password" type="password" autoComplete="new-password" placeholder="Confirm new password" value={pw2} onChange={(e) => setPw2(e.target.value)} className={input} />
            {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-600' : 'text-red-600'}`}>{msg.text}</p>}
            <button type="submit" className="rounded-xl bg-medical-600 px-4 py-2 text-sm font-semibold text-white hover:bg-medical-700">Update password</button>
          </form>
        </Card>
      </div>
    </>
  );
}
