import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '../lib/monitoring';

/** Catches render crashes, reports them, and shows a recoverable screen instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError(error, `render${info.componentStack ? `: ${info.componentStack.split('\n')[1]?.trim() ?? ''}` : ''}`);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="max-w-md rounded-3xl border border-slate-200 bg-surface p-8 text-center shadow-xl">
          <p className="text-lg font-bold text-slate-900">Something went wrong</p>
          <p className="mt-2 text-sm text-slate-600">The error has been recorded. Reload the page to continue; no data was lost.</p>
          <button onClick={() => window.location.reload()} className="mt-6 rounded-xl bg-medical-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-medical-700">Reload</button>
        </div>
      </div>
    );
  }
}
