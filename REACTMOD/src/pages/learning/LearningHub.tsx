import { CheckCircle2, GraduationCap, Loader2, XCircle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Card, DemoBanner, PageHeader } from '../../components/ui';
import { ANALYTES } from '../../lib/labRules';
import { buildQuiz, type TeachingCase } from '../../lib/learning';
import { portalApi } from '../../lib/portalApi';

/** Learning Hub: de-identified, released lab cases as short quizzes. */
export function LearningHub() {
  const [cases, setCases] = useState<TeachingCase[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});

  useEffect(() => {
    portalApi.teachingCases()
      .then((c) => { setCases(c); setSelected(c[0]?.id ?? null); })
      .catch((e: Error) => { setError(e.message); setCases([]); });
  }, []);

  const tc = cases?.find((c) => c.id === selected) ?? null;
  const quiz = useMemo(() => (tc ? buildQuiz(tc) : []), [tc]);
  const done = Object.keys(answers).length;
  const correct = Object.entries(answers).filter(([qid, a]) => cases?.flatMap(buildQuiz).find((q) => q.id === qid)?.answer === a).length;

  function answer(qid: string, i: number, isRight: boolean) {
    if (answers[qid] !== undefined) return;
    setAnswers((a) => ({ ...a, [qid]: i }));
    if (tc && qid.endsWith(':decision')) void portalApi.recordAttempt(tc.id, isRight);
  }

  return (
    <>
      {portalApi.mode === 'demo' && <DemoBanner />}
      <PageHeader title="Learning Hub" subtitle="Real lab cases, de-identified and signed off by a professional. Decide what the lab should do." action={done > 0 ? <Badge tone="blue">{correct}/{done} correct</Badge> : undefined} />
      {error && <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}
      {!cases && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading cases…</p>}
      {cases && cases.length === 0 && !error && <Card className="text-center text-sm text-slate-600"><GraduationCap className="mx-auto mb-2 h-8 w-8 text-slate-400" />No teaching cases yet. Lab professionals share released cases from Lab review.</Card>}

      {cases && cases.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
          <Card className="!p-3">
            <ul className="space-y-1">
              {cases.map((c) => (
                <li key={c.id}>
                  <button onClick={() => setSelected(c.id)} aria-current={c.id === selected} className={`w-full rounded-xl px-3 py-2.5 text-left text-sm ${c.id === selected ? 'bg-medical-50 font-semibold text-medical-700' : 'text-slate-700 hover:bg-slate-50'}`}>
                    {c.title}
                    <span className="block text-xs font-normal text-slate-400">{c.sex === 'F' ? 'Female' : 'Male'}, {c.ageBand}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          {tc && (
            <div className="space-y-6">
              <Card>
                <h2 className="text-lg font-bold text-slate-900">{tc.title}</h2>
                <p className="mb-4 text-sm text-slate-500">{tc.sex === 'F' ? 'Female' : 'Male'}, age {tc.ageBand} · ruleset {tc.rulesetVersion}</p>
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase text-slate-400"><tr><th className="pb-2">Test</th><th className="pb-2">Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {tc.results.map((r) => <tr key={r.analyte}><td className="py-2 text-slate-700">{ANALYTES[r.analyte]?.name ?? r.analyte}</td><td className="py-2 font-semibold text-slate-900">{r.value} {r.unit}</td></tr>)}
                  </tbody>
                </table>
              </Card>
              {quiz.map((q) => {
                const picked = answers[q.id];
                return (
                  <Card key={q.id}>
                    <p className="mb-3 font-semibold text-slate-900">{q.prompt}</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {q.options.map((opt, i) => {
                        const state = picked === undefined ? 'idle' : i === q.answer ? 'right' : i === picked ? 'wrong' : 'idle';
                        return (
                          <button key={opt} onClick={() => answer(q.id, i, i === q.answer)} disabled={picked !== undefined}
                            className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-left text-sm font-medium ${state === 'right' ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : state === 'wrong' ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-200 bg-surface text-slate-700 hover:bg-slate-50'}`}>
                            {state === 'right' && <CheckCircle2 className="h-4 w-4" />}{state === 'wrong' && <XCircle className="h-4 w-4" />}{opt}
                          </button>
                        );
                      })}
                    </div>
                    {picked !== undefined && <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700"><b>{picked === q.answer ? 'Correct.' : 'Not quite.'}</b> {q.explanation}</p>}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
    </>
  );
}
