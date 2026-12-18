import { ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Card, DemoBanner, PageHeader } from '../../components/ui';
import { labApi, type LabItem } from '../../lib/labApi';
import { reviewStatus } from '../../lib/labRules';
import { buildQueue, LANES, type Lane } from '../../lib/workQueue';

const TONE: Record<Lane, { bar: string; badge: 'red' | 'blue' | 'amber' | 'green' | 'slate' }> = {
  critical: { bar: 'border-l-red-500', badge: 'red' },
  recollect: { bar: 'border-l-indigo-500', badge: 'blue' },
  review: { bar: 'border-l-amber-500', badge: 'amber' },
  ready: { bar: 'border-l-emerald-500', badge: 'green' },
  done: { bar: 'border-l-slate-300', badge: 'slate' },
};

/** "What needs me now": every report in exactly one lane, most urgent first. */
export function ProWorkQueue() {
  const [items, setItems] = useState<LabItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  async function load() {
    setError(null);
    try {
      const labs = await labApi.listLabs();
      const all = (await Promise.all(labs.map((l) => labApi.listItems(l.id)))).flat();
      setItems(all);
    } catch (e) {
      setError((e as Error).message);
      setItems([]);
    }
  }
  useEffect(() => { void load(); }, []);

  const queue = useMemo(() => buildQueue(items ?? []), [items]);
  const open = items ? items.length - queue.done.length : 0;

  return (
    <>
      {labApi.mode === 'demo' && <DemoBanner />}
      <PageHeader
        title="Work queue"
        subtitle={items ? `${open} report(s) need attention · ${queue.critical.length} critical` : 'Loading…'}
        action={<button onClick={() => void load()} aria-label="Refresh" className="rounded-xl border border-slate-200 bg-surface p-2 text-slate-600 hover:bg-slate-50"><RefreshCw className="h-4 w-4" /></button>}
      />
      {error && <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}
      {!items && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}

      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-5">
        {LANES.map(({ lane, label }) => (
          <div key={lane} className={`rounded-2xl border border-l-4 border-slate-100 bg-surface p-4 shadow-sm ${TONE[lane].bar}`}>
            <p className="text-xs font-semibold text-slate-500">{label}</p>
            <p className="text-2xl font-bold text-slate-900">{queue[lane].length}</p>
          </div>
        ))}
      </div>

      {items && open === 0 && <Card className="mb-6 text-center text-sm text-slate-600">Nothing waiting. Import results in Lab review.</Card>}

      {LANES.filter((l) => l.lane !== 'done' || showDone).map(({ lane, label, hint }) => queue[lane].length > 0 && (
        <section key={lane} className="mb-6" aria-label={label}>
          <h2 className="mb-1 text-sm font-bold uppercase tracking-wider text-slate-500">{label}</h2>
          <p className="mb-3 text-xs text-slate-400">{hint}</p>
          <ul className="space-y-2">
            {queue[lane].map((i) => (
              <li key={i.key}>
                <Link to={`/pro/lab-review?item=${encodeURIComponent(i.key)}`} className={`flex items-center gap-4 rounded-xl border border-l-4 border-slate-100 bg-surface px-4 py-3 shadow-sm transition hover:border-medical-200 ${TONE[lane].bar}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-slate-900">{i.title}</p>
                    <p className="truncate text-xs text-slate-500">{i.evaluation.flags.slice(0, 2).map((f) => f.message).join(' · ') || 'All rules passed'}</p>
                  </div>
                  {reviewStatus(i.reviews) === 'held' && <Badge>held</Badge>}
                  <Badge tone={TONE[lane].badge}>{i.evaluation.flags.length} flag(s)</Badge>
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {queue.done.length > 0 && (
        <button onClick={() => setShowDone((v) => !v)} className="text-sm font-semibold text-medical-600">{showDone ? 'Hide' : 'Show'} done ({queue.done.length})</button>
      )}
    </>
  );
}
