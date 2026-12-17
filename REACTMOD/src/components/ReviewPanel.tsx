import { CheckCircle2, ClipboardCheck, MessageSquare, PauseCircle, PhoneCall, RotateCcw } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  ACTION_LABEL, availableActions, reviewStatus, validateReviewAction,
  type Decision, type ReviewAction, type ReviewEntry,
} from '../lib/labRules';
import { Badge, Card } from './ui';

const ICON: Record<ReviewAction, typeof CheckCircle2> = {
  released: CheckCircle2, recollect_requested: RotateCcw, clinician_called: PhoneCall, held: PauseCircle, comment: MessageSquare,
};
const TRAIL_LABEL: Record<ReviewAction, string> = {
  released: 'Released', recollect_requested: 'Recollection requested', clinician_called: 'Clinician called', held: 'Put on hold', comment: 'Comment',
};
const STATUS_TONE = { pending: 'amber', held: 'slate', released: 'green', recollect_requested: 'blue' } as const;
const STATUS_LABEL = { pending: 'Pending review', held: 'On hold', released: 'Released', recollect_requested: 'Recollection requested' };

const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/**
 * Review & sign-off. Uses the shared rules in lib/labRules/review.ts, which the database also
 * enforces (trigger enforce_review_rules), so the UI never offers an action the server would reject.
 */
export function ReviewPanel(props: { decision: Decision; history: ReviewEntry[]; reviewer: string; onAdd: (e: ReviewEntry) => Promise<string | null> }) {
  const { decision, history, reviewer, onAdd } = props;
  const [action, setAction] = useState<ReviewAction | null>(null);
  const [note, setNote] = useState('');
  const [called, setCalled] = useState('');
  const [calledAt, setCalledAt] = useState(nowLocal);
  const [readBack, setReadBack] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const status = reviewStatus(history);
  const actions = availableActions(decision, history);

  function choose(a: ReviewAction) {
    setAction(a);
    setError(null);
    if (a === 'clinician_called') { setCalledAt(nowLocal()); setReadBack(false); }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!action) return;
    const draft = {
      action, note,
      callDetails: action === 'clinician_called' ? { called, at: new Date(calledAt).toISOString(), readBack } : undefined,
    };
    const problem = validateReviewAction(decision, history, draft);
    if (problem) return setError(problem);
    setSaving(true);
    // Live mode: saved to review_actions, where the database trigger re-checks the same rules.
    const saveError = await onAdd({ ...draft, by: reviewer, at: new Date().toISOString() });
    setSaving(false);
    if (saveError) return setError(saveError);
    setAction(null); setNote(''); setCalled(''); setError(null);
  }

  const input = 'w-full rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-medical-500';

  return (
    <Card className="mt-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-bold text-slate-900"><ClipboardCheck className="h-4 w-4 text-medical-600" /> Review &amp; sign-off</h2>
        <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
      </div>

      {decision === 'critical-call' && !history.some((h) => h.action === 'clinician_called') && (
        <p className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">Critical result: phone the requesting clinician and document the call (with read-back) before anything can be released.</p>
      )}
      {decision === 'recollect' && status === 'pending' && (
        <p className="mb-4 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-700">This result cannot be released. Request a new sample.</p>
      )}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Review actions">
        {actions.map((a) => {
          const Icon = ICON[a];
          return (
            <button key={a} onClick={() => choose(a)} aria-pressed={action === a} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold ${action === a ? 'border-medical-500 bg-medical-50 text-medical-700' : 'border-slate-200 bg-surface text-slate-700 hover:bg-slate-50'}`}>
              <Icon className="h-4 w-4" /> {ACTION_LABEL[a]}
            </button>
          );
        })}
      </div>

      {action && (
        <form onSubmit={submit} className="mt-4 space-y-3 rounded-2xl border border-slate-100 bg-slate-50 p-4">
          {action === 'clinician_called' && (
            <div className="grid gap-3 md:grid-cols-2">
              <div><label htmlFor="rv-called" className="mb-1 block text-xs font-semibold text-slate-600">Who was called (name, role)</label><input id="rv-called" value={called} onChange={(e) => setCalled(e.target.value)} className={input} placeholder="Dr A. Bello, ward registrar" /></div>
              <div><label htmlFor="rv-at" className="mb-1 block text-xs font-semibold text-slate-600">When</label><input id="rv-at" type="datetime-local" value={calledAt} onChange={(e) => setCalledAt(e.target.value)} className={input} /></div>
              <label className="flex items-center gap-2 text-sm text-slate-700 md:col-span-2"><input type="checkbox" checked={readBack} onChange={(e) => setReadBack(e.target.checked)} className="h-4 w-4" /> The clinician read the value back correctly</label>
            </div>
          )}
          <div>
            <label htmlFor="rv-note" className="mb-1 block text-xs font-semibold text-slate-600">Note{action === 'comment' || (action === 'released' && decision !== 'auto-verify') ? ' (required)' : ' (optional)'}</label>
            <textarea id="rv-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={input} />
          </div>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAction(null)} className="rounded-xl border border-slate-200 bg-surface px-4 py-2 text-sm font-semibold">Cancel</button>
            <button type="submit" disabled={saving} className="rounded-xl bg-medical-600 px-4 py-2 text-sm font-semibold text-white hover:bg-medical-700 disabled:opacity-60">{saving ? 'Saving…' : `Save: ${ACTION_LABEL[action]}`}</button>
          </div>
        </form>
      )}

      <h3 className="mb-2 mt-6 text-xs font-bold uppercase tracking-wider text-slate-400">Audit trail</h3>
      {history.length === 0 ? (
        <p className="text-sm text-slate-500">No review actions yet.</p>
      ) : (
        <ol className="relative space-y-4 border-l border-slate-200 pl-6">
          {history.map((h, i) => {
            const Icon = ICON[h.action];
            return (
              <li key={i} className="relative">
                <span className="absolute -left-[1.95rem] top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-surface text-medical-600 ring-2 ring-slate-200"><Icon className="h-3 w-3" /></span>
                <p className="text-sm font-semibold text-slate-900">{TRAIL_LABEL[h.action]}</p>
                <p className="text-xs text-slate-500">{h.by} · {new Date(h.at).toLocaleString()}</p>
                {h.callDetails && <p className="text-xs text-slate-600">Called {h.callDetails.called} at {new Date(h.callDetails.at).toLocaleString()} · read-back confirmed</p>}
                {h.note && <p className="text-sm text-slate-700">{h.note}</p>}
              </li>
            );
          })}
        </ol>
      )}
      <p className="mt-4 text-xs text-slate-400">Entries are permanent: they cannot be edited or deleted, only followed by a comment.</p>
    </Card>
  );
}
