import { KeyRound, Loader2, Sparkles } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Badge, Card, DemoBanner, PageHeader } from '../../components/ui';
import type { CheckResult } from '../../lib/aiExplain/contract';
import { ANALYTES, referenceRangeFor } from '../../lib/labRules';
import { DEMO_PATIENT_CODE, portalApi, type PatientResult } from '../../lib/portalApi';

/** Patient results portal: link with a code from the lab, then see RELEASED results and explanations. */
export function MyResults() {
  const [results, setResults] = useState<PatientResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [linkMsg, setLinkMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [explained, setExplained] = useState<Record<string, CheckResult | 'loading'>>({});

  async function load() {
    try { setResults(await portalApi.myResults()); } catch (e) { setError((e as Error).message); setResults([]); }
  }
  useEffect(() => { void load(); }, []);

  async function link(e: FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    const out = await portalApi.claimCode(code);
    setBusy(false);
    setLinkMsg(out.ok ? { ok: true, text: `Linked to ${out.lab}. Results appear here once a lab professional has released them.` } : { ok: false, text: out.error ?? 'That code did not work.' });
    if (out.ok) { setCode(''); await load(); }
  }

  async function explain(r: PatientResult) {
    setExplained((x) => ({ ...x, [r.evaluationId]: 'loading' }));
    const out = await portalApi.explainForPatient(r);
    setExplained((x) => ({ ...x, [r.evaluationId]: out }));
  }

  return (
    <>
      {portalApi.mode === 'demo' && <DemoBanner />}
      <PageHeader title="My results" subtitle="Lab results released to you by a lab professional." />

      <Card className="mb-6">
        <form onSubmit={link} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor="link-code" className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-slate-700"><KeyRound className="h-4 w-4 text-medical-600" /> Add results with the code from your lab</label>
            <input id="link-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XXXX" autoComplete="off" className="w-full rounded-xl border border-slate-200 bg-surface px-4 py-2.5 font-mono text-sm uppercase outline-none focus:ring-2 focus:ring-medical-500" />
          </div>
          <button type="submit" disabled={busy} className="rounded-xl bg-medical-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-medical-700 disabled:opacity-60">{busy ? 'Checking…' : 'Link results'}</button>
        </form>
        {portalApi.mode === 'demo' && <p className="mt-2 text-xs text-slate-500">Demo: try <code className="font-mono">{DEMO_PATIENT_CODE}</code>, or a code created in Lab review (after the report is released).</p>}
        {linkMsg && <p role="status" className={`mt-3 text-sm ${linkMsg.ok ? 'text-emerald-600' : 'text-red-600'}`}>{linkMsg.text}</p>}
      </Card>

      {error && <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}
      {!results && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {results && results.length === 0 && !error && <Card className="text-center text-sm text-slate-600">No released results yet. When your lab gives you a code, enter it above.</Card>}

      <div className="space-y-6">
        {results?.map((r) => {
          const ex = explained[r.evaluationId];
          return (
            <Card key={r.evaluationId}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-bold text-slate-900">{r.lab}</h2>
                  <p className="text-xs text-slate-500">{r.releasedAt ? `Released ${new Date(r.releasedAt).toLocaleString()}` : 'Released'}</p>
                </div>
                <button onClick={() => void explain(r)} disabled={ex === 'loading'} className="flex items-center gap-2 rounded-xl bg-medical-50 px-4 py-2 text-sm font-semibold text-medical-700 hover:bg-medical-100 disabled:opacity-60">
                  {ex === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Explain my results
                </button>
              </div>
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase text-slate-400"><tr><th className="pb-2">Test</th><th className="pb-2">Result</th><th className="pb-2">Usual range</th><th className="pb-2" /></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {r.evaluation.normalized.map((x) => {
                    const range = referenceRangeFor(x.analyte, r.report.patient);
                    const out = x.value < range.low || x.value > range.high;
                    return (
                      <tr key={x.analyte}>
                        <td className="py-2.5 font-medium text-slate-700">{ANALYTES[x.analyte].name}</td>
                        <td className="py-2.5 font-bold text-slate-900">{x.value} {x.unit}</td>
                        <td className="py-2.5 text-slate-500">{range.low}–{range.high}</td>
                        <td className="py-2.5 text-right">{out ? <Badge tone="amber">{x.value < range.low ? 'below' : 'above'} range</Badge> : <Badge tone="green">in range</Badge>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {ex && ex !== 'loading' && (ex.ok && ex.explanation ? (
                <div className={`mt-4 rounded-2xl border p-4 ${ex.explanation.urgent ? 'border-red-200 bg-red-50' : 'border-slate-100 bg-slate-50'}`}>
                  <p className={`font-bold ${ex.explanation.urgent ? 'text-red-700' : 'text-slate-900'}`}>{ex.explanation.headline}</p>
                  <p className="mt-1 text-sm text-slate-700">{ex.explanation.summary}</p>
                  {ex.explanation.items.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">{ex.explanation.items.map((i) => <li key={i.ruleId}>{i.explanation}</li>)}</ul>}
                  <p className="mt-2 text-sm font-semibold text-slate-900">{ex.explanation.nextSteps.join(' ')}</p>
                </div>
              ) : <p role="alert" className="mt-4 text-sm text-red-600">An explanation isn't available right now. Please ask your clinician.</p>)}
              <p className="mt-4 text-xs text-slate-400">This is not a diagnosis. Your clinician interprets results with your full history.</p>
            </Card>
          );
        })}
      </div>
    </>
  );
}
