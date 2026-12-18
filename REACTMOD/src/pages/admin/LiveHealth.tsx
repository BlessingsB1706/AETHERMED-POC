import { FunctionsHttpError } from '@supabase/supabase-js';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Card, PageHeader, StatCard } from '../../components/ui';
import { requireSupabase } from '../../lib/supabase';

interface Health {
  checkedAt: string;
  services: { name: string; ok: boolean; detail: string }[];
  stats: Record<string, number | string> | null;
  recentErrors: { message: string; url: string | null; release: string | null; at: string }[];
}

/** Production server health: real checks from the health function (admins only). */
export function LiveHealth() {
  const [h, setH] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    const { data, error: err } = await requireSupabase().functions.invoke('health', { body: {} });
    if (err) {
      let msg = err.message;
      if (err instanceof FunctionsHttpError) { try { msg = (await err.context.json()).error ?? msg; } catch { /* keep */ } }
      setError(`Health check failed: ${msg}. If the health function isn't deployed yet, see GO-LIVE.md step 3.`);
    } else setH(data as Health);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const allOk = h?.services.every((s) => s.ok);
  const st = h?.stats ?? {};
  const n = (k: string) => String(st[k] ?? '—');

  return (
    <>
      <PageHeader title="Server health" subtitle={h ? `Checked ${new Date(h.checkedAt).toLocaleTimeString()}` : 'Checking…'}
        action={<button onClick={() => void load()} disabled={loading} className="flex items-center gap-2 rounded-xl bg-medical-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-medical-700 disabled:opacity-60"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Run check</button>} />
      {error && <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}
      {loading && !h && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Checking…</p>}
      {h && (
        <>
          <div className={`mb-6 flex items-center gap-3 rounded-2xl border p-5 text-lg font-bold ${allOk ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
            {allOk ? <CheckCircle2 className="h-6 w-6" /> : <AlertTriangle className="h-6 w-6" />} {allOk ? 'All systems operational' : 'Something needs attention'}
          </div>
          <Card className="mb-6 !p-0">
            <ul className="divide-y divide-slate-100">
              {h.services.map((s) => (
                <li key={s.name} className="flex items-center justify-between px-6 py-4">
                  <span className="font-semibold text-slate-900">{s.name}</span>
                  <span className="flex items-center gap-3 text-sm text-slate-500">{s.detail}{s.ok ? <Badge tone="green"><CheckCircle2 className="mr-1 h-3 w-3" />OK</Badge> : <Badge tone="red"><XCircle className="mr-1 h-3 w-3" />Problem</Badge>}</span>
                </li>
              ))}
            </ul>
          </Card>
          <div className="mb-6 grid gap-6 md:grid-cols-4">
            <StatCard label="Critical not yet handled" value={n('critical_unreleased')} tone="rose" />
            <StatCard label="Waiting for review" value={n('pending_review')} tone="amber" />
            <StatCard label="Reports (24 h)" value={n('reports_24h')} />
            <StatCard label="Pending verifications" value={n('pending_verifications')} tone="indigo" />
            <StatCard label="AI explanations (24 h)" value={n('ai_explanations_24h')} note={`${n('ai_withheld_24h')} withheld by safety checks`} tone="emerald" />
            <StatCard label="App errors (24 h)" value={n('client_errors_24h')} tone="rose" />
            <StatCard label="Users" value={n('users_total')} />
            <StatCard label="Labs" value={n('labs_total')} />
          </div>
          <Card>
            <h2 className="mb-3 font-bold text-slate-900">Latest app errors</h2>
            {h.recentErrors.length === 0 ? <p className="text-sm text-slate-500">None recorded.</p> : (
              <ul className="divide-y divide-slate-100 text-sm">
                {h.recentErrors.map((e, i) => (
                  <li key={i} className="py-2"><p className="font-mono text-xs text-red-700">{e.message}</p><p className="text-xs text-slate-400">{new Date(e.at).toLocaleString()} · {e.url} · {e.release}</p></li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}
