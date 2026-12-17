import { AlertTriangle, CheckCircle2, Download, FlaskConical, Info, PhoneCall, RotateCcw, Search, Sparkles, Upload } from 'lucide-react';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ReviewPanel } from '../../components/ReviewPanel';
import { Badge, Card, DemoBanner, PageHeader } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { labCases, type LabCase } from '../../data/mock';
import { buildExplainInput, checkExplanation, demoExplain, type Audience } from '../../lib/aiExplain/contract';
import { ANALYTES, evaluate, parseLabCsv, referenceRangeFor, RULESET_VERSION, type CsvError, type Decision, type Flag, type ReviewEntry } from '../../lib/labRules';

const DECISION_UI: Record<Decision, { label: string; text: string; cls: string; icon: typeof CheckCircle2 }> = {
  'auto-verify': { label: 'Auto-verify', text: 'All rules passed. Safe to release without manual review.', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', icon: CheckCircle2 },
  'needs-review': { label: 'Needs review', text: 'A qualified reviewer must check the flags before release.', cls: 'border-amber-200 bg-amber-50 text-amber-800', icon: Search },
  recollect: { label: 'Recollect sample', text: 'Some results are unreliable on this sample. Do not release them.', cls: 'border-indigo-200 bg-indigo-50 text-indigo-700', icon: RotateCcw },
  'critical-call': { label: 'Critical: phone now', text: 'Call the requesting clinician immediately and document the call.', cls: 'border-red-200 bg-red-50 text-red-700', icon: PhoneCall },
};

const flagIcon = (f: Flag) => (f.severity === 'critical' ? PhoneCall : f.severity === 'info' ? Info : AlertTriangle);
const flagTint = (f: Flag) => (f.severity === 'critical' ? 'text-red-600' : f.severity === 'info' ? 'text-medical-600' : 'text-amber-600');

export function ProLabReview() {
  const [idx, setIdx] = useState(0);
  const [imported, setImported] = useState<LabCase[]>([]);
  const [csvErrors, setCsvErrors] = useState<CsvError[]>([]);
  const [audience, setAudience] = useState<Audience>('patient');
  const [showExplain, setShowExplain] = useState(false);
  const [reviews, setReviews] = useState<Record<string, ReviewEntry[]>>({});
  const { user } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const cases = useMemo(() => [...labCases, ...imported], [imported]);
  const c = cases[Math.min(idx, cases.length - 1)];
  const evaluation = useMemo(() => evaluate(c.report, c.history), [c]);
  const explained = useMemo(() => {
    // Demo mode: rule-based stand-in, run through the SAME guardrails the real AI output must pass.
    // Live mode will call supabase/functions/ai-explain instead.
    const input = buildExplainInput(c.report, evaluation, audience);
    return checkExplanation(demoExplain(input), input);
  }, [c, evaluation, audience]);

  async function onCsv(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const { reports, errors } = parseLabCsv(await file.text());
    setCsvErrors(errors);
    const next = reports.map((r) => ({ title: `CSV ${r.id}`, story: `Imported from ${file.name}.`, report: r, history: [] }));
    setImported(next);
    if (next.length) { setIdx(labCases.length); setShowExplain(false); }
    e.target.value = '';
  }
  const ui = DECISION_UI[evaluation.decision];
  const flagsFor = (a: string) => evaluation.flags.filter((f) => f.analyte === a);

  return (
    <>
      <DemoBanner />
      <PageHeader
        title="Lab review (Layer 1 rules engine)"
        subtitle="Deterministic, versioned rules. No AI: every flag names the rule that fired and the numbers behind it."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="blue">Ruleset {RULESET_VERSION}</Badge>
            <a href="/sample-lab-results.csv" download className="flex items-center gap-2 rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Download className="h-4 w-4" /> Sample CSV</a>
            <button onClick={() => fileRef.current?.click()} className="flex items-center gap-2 rounded-xl bg-medical-600 px-3 py-2 text-sm font-semibold text-white hover:bg-medical-700"><Upload className="h-4 w-4" /> Import CSV</button>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={onCsv} aria-label="Import lab results CSV" />
          </div>
        }
      />

      {csvErrors.length > 0 && (
        <div role="alert" className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <p className="mb-1 font-semibold">{csvErrors.length} row(s) skipped:</p>
          <ul className="list-disc pl-5">{csvErrors.slice(0, 8).map((er) => <li key={er.line}>Line {er.line}: {er.message}</li>)}</ul>
        </div>
      )}

      <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="Sample reports">
        {cases.map((x, i) => (
          <button key={x.report.id} role="tab" aria-selected={i === idx} onClick={() => { setIdx(i); setShowExplain(false); }} className={`rounded-full px-4 py-2 text-sm font-semibold ${i === idx ? 'bg-medical-600 text-white' : 'border border-slate-200 bg-surface text-slate-600 hover:bg-slate-50'}`}>
            {x.title}
          </button>
        ))}
      </div>

      <div className={`mb-6 flex items-start gap-4 rounded-2xl border p-5 ${ui.cls}`}>
        <ui.icon className="mt-0.5 h-6 w-6 shrink-0" />
        <div>
          <p className="text-lg font-bold">{ui.label}</p>
          <p className="text-sm">{ui.text}</p>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3 overflow-x-auto !p-0">
          <div className="flex items-center gap-3 p-6 pb-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-medical-50 text-medical-600"><FlaskConical className="h-5 w-5" /></span>
            <div>
              <h2 className="font-bold text-slate-900">{c.report.id} · {c.report.patient.id}</h2>
              <p className="text-xs text-slate-500">
                {c.report.patient.sex === 'F' ? 'Female' : 'Male'}, {c.report.patient.ageYears} y
                {c.report.patient.onAnticoagulant ? ' · on anticoagulant' : ''}
                {' · Duffy status '}{c.report.patient.duffyNull === undefined ? 'unknown' : c.report.patient.duffyNull ? 'null' : 'positive'}
              </p>
            </div>
          </div>
          <p className="px-6 pb-4 text-sm text-slate-600">{c.story}</p>
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr><th className="px-6 py-3">Test</th><th className="px-6 py-3">As received</th><th className="px-6 py-3">Canonical</th><th className="px-6 py-3">Reference used</th><th className="px-6 py-3">Rules</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {c.report.results.map((r) => {
                const def = ANALYTES[r.analyte];
                const norm = evaluation.normalized.find((n) => n.analyte === r.analyte);
                const range = referenceRangeFor(r.analyte, c.report.patient);
                const fs = flagsFor(r.analyte);
                return (
                  <tr key={r.analyte}>
                    <td className="px-6 py-3 font-semibold text-slate-900">{def.name}</td>
                    <td className="px-6 py-3 text-slate-600">{r.value} {r.unit}</td>
                    <td className="px-6 py-3 font-semibold text-slate-900">{norm ? `${norm.value} ${def.unit}` : '—'}</td>
                    <td className="px-6 py-3 text-slate-500">{range.low}–{range.high}</td>
                    <td className="px-6 py-3">
                      {fs.length === 0 ? <Badge tone="green">pass</Badge> : fs.map((f) => <Badge key={f.ruleId} tone={f.severity === 'critical' ? 'red' : f.severity === 'info' ? 'blue' : 'amber'}>{f.kind}</Badge>)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {c.history.length > 0 && <p className="px-6 py-4 text-xs text-slate-500">Compared with {c.history.length} earlier report(s) for delta checks.</p>}
        </Card>

        <Card className="xl:col-span-2">
          <h2 className="mb-4 font-bold text-slate-900">Flags ({evaluation.flags.length})</h2>
          {evaluation.flags.length === 0 && <p className="text-sm text-slate-500">No rule fired.</p>}
          <ul className="space-y-4">
            {evaluation.flags.map((f) => {
              const Icon = flagIcon(f);
              return (
                <li key={f.ruleId} className="rounded-xl border border-slate-100 bg-slate-50 p-4">
                  <p className={`flex items-start gap-2 text-sm font-semibold ${flagTint(f)}`}><Icon className="mt-0.5 h-4 w-4 shrink-0" />{f.message}</p>
                  <p className="mt-2 text-xs text-slate-500"><span className="font-semibold text-slate-600">Evidence:</span> {f.evidence}</p>
                  <p className="text-xs text-slate-500"><span className="font-semibold text-slate-600">Action:</span> {f.action}</p>
                  <p className="mt-2 font-mono text-[11px] text-slate-400">{f.ruleId}</p>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
      <ReviewPanel
        key={c.report.id}
        decision={evaluation.decision}
        history={reviews[c.report.id] ?? []}
        reviewer={user?.name ?? 'Reviewer'}
        onAdd={(e) => setReviews((r) => ({ ...r, [c.report.id]: [...(r[c.report.id] ?? []), e] }))}
      />

      <Card className="mt-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="flex items-center gap-2 font-bold text-slate-900"><Sparkles className="h-4 w-4 text-medical-600" /> Explain this report (Layer 2)</h2>
            <p className="text-xs text-slate-500">The AI explains the flags; it can never change the decision. Demo mode uses a rule-based stand-in that passes the same safety checks.</p>
          </div>
          <div className="flex items-center gap-2">
            <div role="tablist" aria-label="Audience" className="inline-grid grid-cols-2 rounded-xl bg-slate-200 p-1">
              {(['patient', 'clinician'] as const).map((a) => (
                <button key={a} role="tab" aria-selected={audience === a} onClick={() => setAudience(a)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${audience === a ? 'bg-surface text-medical-600 shadow-sm' : 'text-slate-500'}`}>{a}</button>
              ))}
            </div>
            <button onClick={() => setShowExplain(true)} className="rounded-xl bg-medical-600 px-4 py-2 text-sm font-semibold text-white hover:bg-medical-700">Explain</button>
          </div>
        </div>
        {showExplain && (explained.ok && explained.explanation ? (
          <div className={`mt-5 rounded-2xl border p-5 ${explained.explanation.urgent ? 'border-red-200 bg-red-50' : 'border-slate-100 bg-slate-50'}`}>
            <p className={`font-bold ${explained.explanation.urgent ? 'text-red-700' : 'text-slate-900'}`}>{explained.explanation.headline}</p>
            <p className="mt-2 text-sm text-slate-700">{explained.explanation.summary}</p>
            {explained.explanation.items.length > 0 && (
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-700">{explained.explanation.items.map((i) => <li key={i.ruleId}>{i.explanation}</li>)}</ul>
            )}
            <p className="mt-3 text-sm font-semibold text-slate-900">Next: {explained.explanation.nextSteps.join(' ')}</p>
            <p className="mt-3 font-mono text-[11px] text-slate-400">sources: {explained.explanation.sources.join(', ')} · passed safety checks</p>
          </div>
        ) : (
          <p role="alert" className="mt-5 text-sm text-red-600">Explanation withheld: {explained.problems.join('; ')}</p>
        ))}
      </Card>

      <p className="mt-6 text-xs text-slate-500">Reference values are illustrative adult ranges. A lab's pathologist must validate every range, limit and analyser index before real use.</p>
    </>
  );
}
