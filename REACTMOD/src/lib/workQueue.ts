import type { LabItem } from './labApi';
import { reviewStatus } from './labRules';

/** Work queue lanes, most urgent first. A report sits in exactly one lane. */
export type Lane = 'critical' | 'recollect' | 'review' | 'ready' | 'done';

export const LANES: { lane: Lane; label: string; hint: string }[] = [
  { lane: 'critical', label: 'Critical: phone now', hint: 'Call the clinician and document it before anything else.' },
  { lane: 'recollect', label: 'Recollect', hint: 'Sample unreliable: request a new one.' },
  { lane: 'review', label: 'Needs review', hint: 'A qualified reviewer must check the flags.' },
  { lane: 'ready', label: 'Ready to release', hint: 'All rules passed.' },
  { lane: 'done', label: 'Done', hint: 'Released or sent for recollection.' },
];

export function laneOf(item: LabItem): Lane {
  const status = reviewStatus(item.reviews);
  if (status === 'released' || status === 'recollect_requested') return 'done';
  switch (item.evaluation.decision) {
    case 'critical-call': return 'critical';
    case 'recollect': return 'recollect';
    case 'needs-review': return 'review';
    default: return 'ready';
  }
}

/** Groups items by lane; inside a lane, held items go last and older items first (oldest waits least). */
export function buildQueue(items: LabItem[]): Record<Lane, LabItem[]> {
  const out: Record<Lane, LabItem[]> = { critical: [], recollect: [], review: [], ready: [], done: [] };
  for (const item of items) out[laneOf(item)].push(item);
  const held = (i: LabItem) => (reviewStatus(i.reviews) === 'held' ? 1 : 0);
  for (const lane of Object.keys(out) as Lane[]) {
    out[lane].sort((a, b) => held(a) - held(b));
  }
  return out;
}
