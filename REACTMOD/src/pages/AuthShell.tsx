import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../lib/theme';

/** Shared frame for login, sign-up, reset and pending screens. */
export function AuthShell({ title, wide = false, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 to-medical-50 px-4 py-12">
      <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'} rounded-3xl border border-slate-200/60 bg-surface/90 p-8 shadow-xl backdrop-blur-md sm:p-10`}>
        <div className="mb-6 flex items-center justify-between">
          <Link to="/" className="inline-flex items-center text-sm font-medium text-slate-400 hover:text-medical-600"><ArrowLeft className="mr-1 h-4 w-4" /> Home</Link>
          <ThemeToggle />
        </div>
        <div className="mb-8 flex flex-col items-center gap-4 text-center">
          <Logo />
          <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
        </div>
        {children}
      </div>
    </div>
  );
}

export const authInput = 'w-full rounded-xl border border-slate-200 bg-surface px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-medical-500';
export const authButton = 'w-full rounded-xl bg-medical-600 px-4 py-3.5 font-semibold text-white shadow-lg shadow-medical-600/30 hover:bg-medical-700 disabled:opacity-60';
