import { describe, expect, it } from 'vitest';
import { availableActions, reviewStatus, validateReviewAction, type ReviewEntry } from './review.ts';

const at = '2026-12-17T09:00:00Z';
const entry = (e: Partial<ReviewEntry> & Pick<ReviewEntry, 'action'>): ReviewEntry => ({ note: '', by: 'u1', at, ...e });
const call = entry({ action: 'clinician_called', callDetails: { called: 'Dr Bello', at, readBack: true } });

describe('review sign-off rules', () => {
  it('blocks releasing a critical result until the call is documented with read-back', () => {
    expect(validateReviewAction('critical-call', [], { action: 'released', note: 'ok' })).toMatch(/Document the clinician call/);
    expect(availableActions('critical-call', [])).not.toContain('released');
    expect(validateReviewAction('critical-call', [call], { action: 'released', note: 'Discussed with Dr Bello' })).toBeNull();
    expect(availableActions('critical-call', [call])).toContain('released');
  });

  it('a call without read-back does not count', () => {
    expect(validateReviewAction('critical-call', [], { action: 'clinician_called', note: '', callDetails: { called: 'Dr B', at, readBack: false } })).toMatch(/read the value back/);
    expect(validateReviewAction('critical-call', [], { action: 'clinician_called', note: '', callDetails: { called: ' ', at, readBack: true } })).toMatch(/who was called/);
  });

  it('never releases a recollect result', () => {
    expect(validateReviewAction('recollect', [], { action: 'released', note: 'x' })).toMatch(/cannot be released/);
    expect(availableActions('recollect', [])).not.toContain('released');
  });

  it('requires a note to release a reviewed result, not an auto-verified one', () => {
    expect(validateReviewAction('needs-review', [], { action: 'released', note: '' })).toMatch(/review note/);
    expect(validateReviewAction('auto-verify', [], { action: 'released', note: '' })).toBeNull();
  });

  it('final states only accept comments', () => {
    const released = [entry({ action: 'released', note: 'fine' })];
    expect(reviewStatus(released)).toBe('released');
    expect(availableActions('needs-review', released)).toEqual(['comment']);
    expect(validateReviewAction('needs-review', released, { action: 'held', note: '' })).toMatch(/already released/);
    expect(validateReviewAction('needs-review', released, { action: 'comment', note: 'FYI' })).toBeNull();
  });

  it('tracks held as a non-final state', () => {
    expect(reviewStatus([entry({ action: 'held' })])).toBe('held');
    expect(validateReviewAction('needs-review', [entry({ action: 'held' })], { action: 'released', note: 'checked' })).toBeNull();
  });
});
