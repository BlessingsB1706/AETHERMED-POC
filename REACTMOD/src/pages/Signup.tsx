import { MailCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { homePathFor, useAuth, type Role } from '../lib/auth';
import { AuthShell, authButton } from './AuthShell';

type SignupRole = 'patient' | 'student' | 'professional' | 'institution';
const ROLES: { value: SignupRole; label: string }[] = [
  { value: 'patient', label: 'Patient' },
  { value: 'student', label: 'Student' },
  { value: 'professional', label: 'Professional' },
  { value: 'institution', label: 'Institution' },
];

export default function Signup() {
  const { mode, signInDemo, signUp } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', password: '', confirm: '', role: 'patient' as SignupRole, terms: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmSent, setConfirmSent] = useState(false);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (form.password.length < 12) return setError('Use at least 12 characters for your password.');
    if (form.password !== form.confirm) return setError('Passwords do not match.');
    if (form.role === 'institution') return setError('Institutions are onboarded by our team. Please contact us, or create an individual account.');
    setError(null);

    if (mode === 'demo') {
      const user = signInDemo(form.role as Role, form.email);
      return navigate(homePathFor(user.role));
    }
    setBusy(true);
    const out = await signUp({
      email: form.email.trim(), password: form.password,
      fullName: `${form.firstName} ${form.lastName}`.trim(), requestedRole: form.role,
    });
    setBusy(false);
    if (out.error) return setError(out.error);
    if (out.needsConfirmation) return setConfirmSent(true);
    navigate('/app');
  }

  if (confirmSent) {
    return (
      <AuthShell title="Check your email">
        <div className="text-center">
          <MailCheck className="mx-auto mb-4 h-10 w-10 text-medical-600" />
          <p className="text-sm text-slate-600">We sent a confirmation link to <strong>{form.email}</strong>. Open it to activate your account, then sign in.</p>
          {form.role === 'professional' && <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">Professional accounts are verified by an admin before clinical tools unlock.</p>}
          <Link to="/login" className="mt-6 inline-block font-semibold text-medical-600">Go to sign in</Link>
        </div>
      </AuthShell>
    );
  }

  const input = 'w-full rounded-xl border border-slate-200 bg-surface px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-medical-500';
  return (
    <AuthShell title="Create account" wide>
      <form onSubmit={onSubmit} className="space-y-5">
        <div className="grid gap-5 md:grid-cols-2">
          <div><label htmlFor="fn" className="mb-1.5 block text-sm font-medium text-slate-700">First name</label><input id="fn" required autoComplete="given-name" className={input} value={form.firstName} onChange={(e) => set('firstName', e.target.value)} /></div>
          <div><label htmlFor="ln" className="mb-1.5 block text-sm font-medium text-slate-700">Last name</label><input id="ln" required autoComplete="family-name" className={input} value={form.lastName} onChange={(e) => set('lastName', e.target.value)} /></div>
        </div>
        <div><label htmlFor="em" className="mb-1.5 block text-sm font-medium text-slate-700">Email</label><input id="em" type="email" required autoComplete="email" className={input} value={form.email} onChange={(e) => set('email', e.target.value)} /></div>
        <div className="grid gap-5 md:grid-cols-2">
          <div><label htmlFor="pw" className="mb-1.5 block text-sm font-medium text-slate-700">Password</label><input id="pw" type="password" required minLength={12} autoComplete="new-password" className={input} value={form.password} onChange={(e) => set('password', e.target.value)} /></div>
          <div><label htmlFor="pw2" className="mb-1.5 block text-sm font-medium text-slate-700">Confirm password</label><input id="pw2" type="password" required autoComplete="new-password" className={input} value={form.confirm} onChange={(e) => set('confirm', e.target.value)} /></div>
        </div>
        <fieldset>
          <legend className="mb-3 text-sm font-medium text-slate-700">I am registering as a</legend>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {ROLES.map(({ value, label }) => (
              <label key={value} className={`cursor-pointer rounded-xl border p-3 text-center text-xs font-semibold ${form.role === value ? 'border-medical-500 bg-medical-50 text-medical-700' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}>
                <input type="radio" name="role" value={value} checked={form.role === value} onChange={() => set('role', value)} className="sr-only" /> {label}
              </label>
            ))}
          </div>
          {form.role === 'professional' && <p className="mt-2 text-xs text-slate-500">Professional access is granted after an admin verifies your licence.</p>}
        </fieldset>
        <label className="flex items-start gap-3 text-sm text-slate-600">
          <input type="checkbox" required checked={form.terms} onChange={(e) => set('terms', e.target.checked)} className="mt-1 h-4 w-4" />
          <span>I agree to the Terms of Service and Privacy Policy, and consent to my health data being processed as described there.</span>
        </label>
        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className={authButton}>{busy ? 'Creating account…' : 'Create account'}</button>
      </form>
      <p className="mt-8 text-center text-sm text-slate-600">Already have an account? <Link to="/login" className="font-semibold text-medical-600">Sign in</Link></p>
    </AuthShell>
  );
}
