import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { APP_MODE, DEMO_MODE } from './config';
import { supabase } from './supabase';

export { DEMO_MODE };

export type Role = 'patient' | 'student' | 'professional' | 'admin';
export type Verification = 'not_required' | 'pending' | 'verified' | 'rejected';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  verification: Verification;
  /** What they asked for at sign-up (e.g. professional) while waiting for an admin. */
  requestedRole?: Role | null;
}

export interface SignUpInput {
  email: string;
  password: string;
  fullName: string;
  requestedRole: 'patient' | 'student' | 'professional';
}

interface AuthContextValue {
  mode: 'demo' | 'live';
  user: User | null;
  loading: boolean;
  /** Demo only: pick a portal without a password. */
  signInDemo: (role: Role, email?: string) => User;
  /** Live only. Returns an error message, or null on success. */
  signIn: (email: string, password: string) => Promise<string | null>;
  /** Live only. Returns { error } or { needsConfirmation } when email confirmation is on. */
  signUp: (input: SignUpInput) => Promise<{ error?: string; needsConfirmation?: boolean }>;
  resetPassword: (email: string) => Promise<string | null>;
  updatePassword: (password: string) => Promise<string | null>;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

// ---------------------------------------------------------------- demo

const STORAGE_KEY = 'aethermed.session';
const DEMO_USERS: Record<Role, Omit<User, 'email'>> = {
  patient: { id: 'demo-patient', name: 'Sarah Wilson', role: 'patient', verification: 'not_required' },
  student: { id: 'demo-student', name: 'Sarah Wilson', role: 'student', verification: 'not_required' },
  professional: { id: 'demo-pro', name: 'Dr. Michael Chen', role: 'professional', verification: 'verified' },
  admin: { id: 'demo-admin', name: 'System Admin', role: 'admin', verification: 'not_required' },
};

function readDemoSession(): User | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const u = JSON.parse(raw) as User;
    return { ...u, verification: u.verification ?? 'not_required' };
  } catch {
    return null;
  }
}

export function homePathFor(role: Role): string {
  if (role === 'admin') return '/admin';
  if (role === 'professional') return '/pro';
  return '/patient';
}

const notInDemo = async () => 'Not available in demo mode.';

// ---------------------------------------------------------------- live

interface ProfileRow {
  id: string;
  full_name: string;
  email: string | null;
  role: Role;
  verification: Verification;
  requested_role: Role | null;
}

/** Pure: maps a profiles row to the app user. Exported for tests. */
export function profileToUser(p: ProfileRow, fallbackEmail = ''): User {
  return {
    id: p.id,
    name: p.full_name || p.email || fallbackEmail || 'User',
    email: p.email ?? fallbackEmail,
    role: p.role,
    verification: p.verification,
    requestedRole: p.requested_role,
  };
}

async function loadProfile(userId: string, email: string): Promise<User | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, role, verification, requested_role')
    .eq('id', userId)
    .maybeSingle<ProfileRow>();
  if (error || !data) return null;
  return profileToUser(data, email);
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const live = APP_MODE === 'live';
  const [user, setUser] = useState<User | null>(() => (live ? null : readDemoSession()));
  const [loading, setLoading] = useState(live);

  const refreshProfile = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.auth.getUser();
    setUser(data.user ? await loadProfile(data.user.id, data.user.email ?? '') : null);
  }, []);

  useEffect(() => {
    if (!live || !supabase) return;
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      const u = data.session?.user;
      const profile = u ? await loadProfile(u.id, u.email ?? '') : null;
      if (active) { setUser(profile); setLoading(false); }
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user;
      // Defer the DB call out of the auth callback (supabase-js recommendation).
      setTimeout(async () => {
        const profile = u ? await loadProfile(u.id, u.email ?? '') : null;
        if (active) { setUser(profile); setLoading(false); }
      }, 0);
    });
    return () => { active = false; sub.subscription.unsubscribe(); };
  }, [live]);

  const signInDemo = useCallback((role: Role, email?: string) => {
    const next: User = { ...DEMO_USERS[role], email: email || `${role}@demo.aethermed.local` };
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* memory only */ }
    setUser(next);
    return next;
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) return notInDemo();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return error.message;
    setUser(await loadProfile(data.user.id, data.user.email ?? ''));
    return null;
  }, []);

  const signUp = useCallback(async (input: SignUpInput) => {
    if (!supabase) return { error: await notInDemo() };
    const { data, error } = await supabase.auth.signUp({
      email: input.email,
      password: input.password,
      options: {
        // Only a REQUEST: the database never grants professional/admin from sign-up data.
        data: { full_name: input.fullName, requested_role: input.requestedRole },
        emailRedirectTo: `${window.location.origin}/login`,
      },
    });
    if (error) return { error: error.message };
    if (!data.session) return { needsConfirmation: true };
    setUser(data.user ? await loadProfile(data.user.id, data.user.email ?? '') : null);
    return {};
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    if (!supabase) return notInDemo();
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` });
    return error?.message ?? null;
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) return notInDemo();
    const { error } = await supabase.auth.updateUser({ password });
    return error?.message ?? null;
  }, []);

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
    try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ mode: live ? 'live' : 'demo', user, loading, signInDemo, signIn, signUp, resetPassword, updatePassword, refreshProfile, signOut }),
    [live, user, loading, signInDemo, signIn, signUp, resetPassword, updatePassword, refreshProfile, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/**
 * Client-side route guard. UX only: the database (row-level security) is what actually protects data.
 */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">Loading your account…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (user.verification === 'pending' || user.verification === 'rejected') return <Navigate to="/pending" replace />;
  if (!roles.includes(user.role)) return <Navigate to={homePathFor(user.role)} replace />;
  return <>{children}</>;
}
