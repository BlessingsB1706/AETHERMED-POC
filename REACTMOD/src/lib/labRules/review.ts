import type { Decision } from './types.ts';

/**
 * Review sign-off rules: what a reviewer may do with an evaluated report.
 * The same rules are enforced in the database (trigger enforce_review_rules), so a buggy or
 * malicious client cannot release a result it shouldn't. Keep the two in step.
 */
export type ReviewAction = 'released' | 'recollect_requested' | 'clinician_called' | 'held' | 'comment';

export interface CallDetails {
  /** Who was phoned (name and role), e.g. "Dr A. Bello, ward registrar". */
  called: string;
  /** ISO time of the call. */
  at: string;
  /** The clinician read the value back correctly. */
  readBack: boolean;
}

export interface ReviewEntry {
  action: ReviewAction;
  note: string;
  by: string;
  at: string;
  callDetails?: CallDetails;
}

export type ReviewStatus = 'pending' | 'held' | 'released' | 'recollect_requested';

const FINAL: ReviewAction[] = ['released', 'recollect_requested'];

export const ACTION_LABEL: Record<ReviewAction, string> = {
  released: 'Release result',
  recollect_requested: 'Request recollection',
  clinician_called: 'Document clinician call',
  held: 'Hold',
  comment: 'Add comment',
};

/** Current status: the latest final action wins; otherwise held if ever held; otherwise pending. */
export function reviewStatus(history: ReviewEntry[]): ReviewStatus {
  const final = [...history].reverse().find((h) => FINAL.includes(h.action));
  if (final) return final.action as ReviewStatus;
  return history.some((h) => h.action === 'held') ? 'held' : 'pending';
}

const callDocumented = (history: ReviewEntry[]) =>
  history.some((h) => h.action === 'clinician_called' && h.callDetails?.readBack === true);

/** Returns null if the action is allowed, otherwise the reason it is not. */
export function validateReviewAction(decision: Decision, history: ReviewEntry[], entry: Omit<ReviewEntry, 'by' | 'at'>): string | null {
  const status = reviewStatus(history);
  if ((status === 'released' || status === 'recollect_requested') && entry.action !== 'comment') {
    return `This report is already ${status === 'released' ? 'released' : 'sent for recollection'}; only comments can be added.`;
  }
  if (entry.action === 'comment' && !entry.note.trim()) return 'A comment needs text.';
  if (entry.action === 'clinician_called') {
    if (!entry.callDetails?.called.trim()) return 'Record who was called.';
    if (Number.isNaN(Date.parse(entry.callDetails.at))) return 'Record when the call was made.';
    if (!entry.callDetails.readBack) return 'The clinician must read the value back before the call counts as documented.';
  }
  if (entry.action === 'released') {
    if (decision === 'recollect') return 'Results flagged for recollection cannot be released. Request a new sample.';
    if (decision === 'critical-call' && !callDocumented(history)) return 'Document the clinician call (with read-back) before releasing a critical result.';
    if ((decision === 'needs-review' || decision === 'critical-call') && !entry.note.trim()) return 'Add a review note before releasing.';
  }
  return null;
}

/** Actions to offer in the UI for the current state (each may still need input to pass validation). */
export function availableActions(decision: Decision, history: ReviewEntry[]): ReviewAction[] {
  const status = reviewStatus(history);
  if (status === 'released' || status === 'recollect_requested') return ['comment'];
  switch (decision) {
    case 'auto-verify':
      return ['released', 'held', 'comment'];
    case 'needs-review':
      return ['released', 'held', 'recollect_requested', 'comment'];
    case 'recollect':
      return ['recollect_requested', 'held', 'comment'];
    case 'critical-call':
      return callDocumented(history)
        ? ['released', 'held', 'recollect_requested', 'clinician_called', 'comment']
        : ['clinician_called', 'held', 'comment'];
  }
}
