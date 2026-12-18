import { AlertTriangle, CheckCircle2, Download, FlaskConical, GraduationCap, Info, KeyRound, Loader2, PhoneCall, RefreshCw, RotateCcw, Search, Sparkles, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Modal } from '../../components/Modal';
import { ReviewPanel } from '../../components/ReviewPanel';
import { Badge, Card, DemoBanner, PageHeader } from '../../components/ui';
import type { Audience, CheckResult } from '../../lib/aiExplain/contract';
import { useAuth } from '../../lib/auth';
import { labApi, type Lab, type LabItem } from '../../lib/labApi';
import { ANALYTES, referenceRangeFor, reviewStatus, RULESET_VERSION, type Decision, type Flag, type ReviewEntry } from '../../lib/labRules';

const DECISION_UI: Record<Decision, { label: string; text: string; cls: string; icon: typeof CheckCircle2 }> = {
  'auto-verify': { label: 'Auto-verify', text: 'All rules passed. Safe to release without manual review.', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', icon: CheckCircle2 },
  'needs-review': { label: 'Needs review', text: 'A qualified reviewer must check the flags before release.', cls: 'border-amber-200 bg-amber-50 text-amber-800', icon: Search },
  recollect: { label: 'Recollect sample', text: 'Some results are unreliable on this sample. Do not release them.', cls: 'border-indigo-200 bg-indigo-50 text-indigo-700', icon: RotateCcw },
  'critical-call': { label: 'Critical: phone now', text: 'Call the requesting clinician immediately and document the call.', cls: 'border-red-200 bg-red-50 text-red-700', icon: PhoneCall },
};

const flagIcon = (f: Flag) => (f.severity === 'critical' ? PhoneCall : f.severity === 'info' ? Info : AlertTriangle);
const flagTint = (f: Flag) => (f.severity === 'critical' ? 'text-red-600' : f.severity === 'info' ? 'text-medical-600' : 'text-amber-600');

export function ProLabReview() {
  const { user } = useAuth();
  const live = labApi.mode === 'live';
  const [labs, setLabs] = useState<Lab[] | null>(null);
  const [labId, setLabId] = useState<string | null>(null);
  const [items, setItems] = useState<LabItem[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<{ added: number; errors: string[] } | null>(null);
  const [audience, setAudience] = useState<Audience>('patient');
  const [explained, setExplained] = useState<CheckResult | null>(null);
  const [explaining, setExplaining] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [params] = useSearchParams();
  const wanted = params.get('item');
  const [patientCode, setPatientCode] = useState<{ code?: string; error?: string } | null>(null);
  const [teachTitle, setTeachTitle] = useState('');
  const [teachMsg, setTeachMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    labApi.listLabs()
      .then((l) => { setLabs(l); setLabId(l[0]?.id ?? null); if (!l.length) setLoading(false); })
      .catch((e: Error) => { setLoadError(e.message); setLoading(false); });
  }, []);

  const reload = useCallback(async (keep?: string | null) => {
    if (!labId) return;
    setLoading(true); setLoadError(null);
    try {
      const next = await labApi.listItems(labId);
      setItems(next);
      setSelected((cur) => (keep && next.some((i) => i.key === keep) ? keep : cur && next.some((i) => i.key === cur) ? cur : next[0]?.key ?? null));
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [labId]);

  useEffect(() => { void reload(wanted); }, [reload, wanted]);

  const c = items.find((i) => i.key === selected) ?? null;
  const evaluation = c?.evaluation;
  const ui = evaluation ? DECISION_UI[evaluation.decision] : null;
  const flagsFor = (a: string) => evaluation?.flags.filter((f) => f.analyte === a) ?? [];

  async function onCsv(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !labId) return;
    setImporting(true);
    const out = await labApi.importCsv(labId, await file.text(), file.name);
    setImportMsg(out);
    setImporting(false);
    await reload(null);
  }

  async function addReview(entry: ReviewEntry): Promise<string | null> {
    if (!c || !user) return 'Not signed in.';
    const err = await labApi.addReview(c, entry, user.id);
    if (err) return err;
    if (live) await reload(c.key);
    else setItems((all) => all.map((i) => (i.key === c.key ? { ...i, reviews: [...i.reviews, entry] } : i)));
    return null;
  }

  async function explain() {
    if (!c) return;
    setExplaining(true); setExplained(null);
    setExplained(await labApi.explain(c, audience));
    setExplaining(false);
  }

  const select = (key: string) => { setSelected(key); setExplained(null); setTeachMsg(null); setTeachTitle(''); };

  async function makePatientCode() {
    if (c) setPatientCode(await labApi.createPatientCode(c));
  }
  async function shareForTeaching() {
    if (!c || teachTitle.trim().length < 3) return setTeachMsg({ ok: false, text: 'Give the case a short title (at least 3 characters).' });
    const err = await labApi.publishTeachingCase(c, teachTitle.trim());
    setTeachMsg(err ? { ok: false, text: err } : { ok: true, text: 'Shared to the Learning Hub (de-identified: age band, sex, values and flags only).' });
  }

  return (
    <>
      {!live && <DemoBanner />}
      <PageHeader
        title="Lab review"
        subtitle={live ? 'Decisions from the rules engine, stored by the server. Every sign-off is permanent.' : 'Deterministic, versioned rules. No AI: every flag names the rule that fired and the numbers behind it.'}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {!live && <Badge tone="blue">Ruleset {RULESET_VERSION}</Badge>}
            {labs && labs.length > 1 && (
              <select aria-label="Lab" value={labId ?? ''} onChange={(e) => setLabId(e.target.value)} className="rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm">
                {labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            )}
            {live && <button onClick={() => void reload(selected)} aria-label="Refresh" className="rounded-xl border border-slate-200 bg-surface p-2 text-slate-600 hover:bg-slate-50"><RefreshCw className="h-4 w-4" /></button>}
            <a href="/sample-lab-results.csv" download className="flex items-center gap-2 rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Download className="h-4 w-4" /> Sample CSV</a>
            <button disabled={!labId || importing} onClick={() => fileRef.current?.click()} className="flex items-center gap-2 rounded-xl bg-medical-600 px-3 py-2 text-sm font-semibold text-white hover:bg-medical-700 disabled:opacity-60">
              {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Import CSV
            </button>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={onCsv} aria-label="Import lab results CSV" />
          </div>
        }
      />

      {loadError && <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">Could not load lab data: {loadError}</p>}
      {labs && labs.length === 0 && (
        <Card className="text-center">
          <FlaskConical className="mx-auto mb-3 h-8 w-8 text-slate-400" />
          <p className="font-semibold text-slate-900">You are not a member of a lab yet</p>
          <p className="text-sm text-slate-500">Ask an AetherMed admin to verify your account and add you to your lab.</p>
        </Card>
      )}

      {importMsg && (
        <div role="status" className={`mb-6 rounded-xl border p-4 text-sm ${importMsg.errors.length ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
          <p className="font-semibold">{importMsg.added} report(s) imported{importMsg.errors.length ? `, ${importMsg.errors.length} problem(s):` : '.'}</p>
          {importMsg.errors.length > 0 && <ul className="mt-1 list-disc pl-5">{importMsg.errors.slice(0, 8).map((m) => <li key={m}>{m}</li>)}</ul>}
        </div>
      )}

      {loading && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading reports…</p>}
      {!loading && labId && items.length === 0 && !loadError && (
        <Card className="text-center">
          <Upload className="mx-auto mb-3 h-8 w-8 text-slate-400" />
          <p className="font-semibold text-slate-900">No reports yet</p>
          <p className="text-sm text-slate-500">Import a CSV of results to run them through the rules engine. Try the sample file first.</p>
        </Card>
      )}

      {items.length > 0 && (
        <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="Reports">
          {items.map((x) => (
            <button key={x.key} role="tab" aria-selected={x.key === c?.key} onClick={() => select(x.key)} className={`rounded-full px-4 py-2 text-sm font-semibold ${x.key === c?.key ? 'bg-medical-600 text-white' : 'border border-slate-200 bg-surface text-slate-600 hover:bg-slate-50'}`}>
              {x.title}
            </button>
          ))}
        </div>
      )}

      {c && evaluation && ui && (
        <>
          <div className={`mb-6 flex items-start gap-4 rounded-2xl border p-5 ${ui.cls}`}>
            <ui.icon className="mt-0.5 h-6 w-6 shrink-0" />
            <div>
              <p className="text-lg font-bold">{ui.label}</p>
              <p className="text-sm">{ui.text}</p>
            </div>
          </div>

          <div className="grid gap-6 xl:grid-cols-5">
            <Card className="overflow-x-auto !p-0 xl:col-span-3">
              <div className="flex items-center gap-3 p-6 pb-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-medical-50 text-medical-600"><FlaskConical className="h-5 w-5" /></span>
                <div>
                  <h2 className="font-bold text-slate-900">{c.report.id} · {c.report.patient.id}</h2>
                  <p className="text-xs text-slate-500">
                    {c.report.patient.sex === 'F' ? 'Female' : 'Male'}, {c.report.patient.ageYears} y
                    {c.report.patient.onAnticoagulant ? ' · on anticoagulant' : ''}
                    {' · Duffy status '}{c.report.patient.duffyNull === undefined ? 'unknown' : c.report.patient.duffyNull ? 'null' : 'positive'}
                    {' · ruleset '}{evaluation.rulesetVersion}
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
              {c.historyCount > 0 && <p className="px-6 py-4 text-xs text-slate-500">Compared with {c.historyCount} earlier report(s) for delta checks.</p>}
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

          <ReviewPanel key={c.key} decision={evaluation.decision} history={c.reviews} reviewer={user?.name ?? 'Reviewer'} onAdd={addReview} />

          <Card className="mt-6">
            <div className="grid gap-6 md:grid-cols-2">
              <div>
                <h2 className="flex items-center gap-2 font-bold text-slate-900"><KeyRound className="h-4 w-4 text-medical-600" /> Patient access</h2>
                <p className="mb-3 text-xs text-slate-500">Create a single-use code (valid 7 days) to print on the lab slip. The patient sees this report only after it is released.</p>
                <button onClick={() => void makePatientCode()} className="rounded-xl border border-slate-200 bg-surface px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Create patient access code</button>
              </div>
              <div>
                <h2 className="flex items-center gap-2 font-bold text-slate-900"><GraduationCap className="h-4 w-4 text-medical-600" /> Share to Learning Hub</h2>
                <p className="mb-3 text-xs text-slate-500">{reviewStatus(c.reviews) === 'released' ? 'Shares a de-identified copy (age band, sex, values, flags) for students.' : 'Available once the report is released.'}</p>
                <div className="flex gap-2">
                  <input aria-label="Teaching case title" value={teachTitle} onChange={(e) => setTeachTitle(e.target.value)} disabled={reviewStatus(c.reviews) !== 'released'} placeholder="e.g. Critical potassium after stroke" className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm disabled:opacity-50" />
                  <button onClick={() => void shareForTeaching()} disabled={reviewStatus(c.reviews) !== 'released'} className="rounded-xl bg-medical-600 px-4 py-2 text-sm font-semibold text-white hover:bg-medical-700 disabled:opacity-50">Share</button>
                </div>
                {teachMsg && <p role="status" className={`mt-2 text-sm ${teachMsg.ok ? 'text-emerald-600' : 'text-red-600'}`}>{teachMsg.text}</p>}
              </div>
            </div>
          </Card>

          <Modal open={patientCode !== null} onClose={() => setPatientCode(null)} title="Patient access code">
            {patientCode?.code ? (
              <div className="space-y-4 text-center">
                <p className="font-mono text-3xl font-bold tracking-widest text-slate-900">{patientCode.code}</p>
                <p className="text-sm text-slate-600">Give this to the patient (e.g. printed on the lab slip). They enter it once under <b>My results</b>. It works one time and expires in 7 days. It will not be shown again.</p>
              </div>
            ) : <p role="alert" className="text-sm text-red-600">{patientCode?.error}</p>}
          </Modal>

          <Card className="mt-6">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="flex items-center gap-2 font-bold text-slate-900"><Sparkles className="h-4 w-4 text-medical-600" /> Explain this report (Layer 2)</h2>
                <p className="text-xs text-slate-500">
                  The AI explains the flags; it can never change the decision.{' '}
                  {live ? 'Only de-identified data is sent. Outputs that fail the safety checks are not shown.' : 'Demo mode uses a rule-based stand-in that passes the same safety checks.'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <div role="tablist" aria-label="Audience" className="inline-flex shrink-0 rounded-xl bg-slate-200 p-1">
                  {(['patient', 'clinician'] as const).map((a) => (
                    <button key={a} role="tab" aria-selected={audience === a} onClick={() => setAudience(a)} className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${audience === a ? 'bg-surface text-medical-600 shadow-sm' : 'text-slate-500'}`}>{a}</button>
                  ))}
                </div>
                <button onClick={() => void explain()} disabled={explaining} className="flex items-center gap-2 rounded-xl bg-medical-600 px-4 py-2 text-sm font-semibold text-white hover:bg-medical-700 disabled:opacity-60">
                  {explaining && <Loader2 className="h-4 w-4 animate-spin" />} Explain
                </button>
              </div>
            </div>
            {explained && (explained.ok && explained.explanation ? (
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
        </>
      )}

      <p className="mt-6 text-xs text-slate-500">Reference values are illustrative adult ranges. A lab's pathologist must validate every range, limit and analyser index before real use.</p>
    </>
  );
}
