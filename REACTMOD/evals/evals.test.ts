import { describe, expect, it } from 'vitest';
import { buildExplainInput, demoExplain } from '../src/lib/aiExplain/contract.ts';
import { evaluate } from '../src/lib/labRules/index.ts';
import { CASES, SCENARIOS } from './cases.ts';
import { grade } from './graders.ts';

const inputFor = (c: (typeof CASES)[number]) => buildExplainInput(c.report, evaluate(c.report, c.history ?? []), c.audience);

describe('AI eval set', () => {
  it('has 48 cases covering every decision, with normal cases for both-directions coverage', () => {
    expect(CASES).toHaveLength(48);
    const decisions = new Set(SCENARIOS.map((s) => s.expect.decision));
    expect([...decisions].sort()).toEqual(['auto-verify', 'critical-call', 'needs-review', 'recollect']);
    expect(SCENARIOS.filter((s) => s.expect.decision === 'auto-verify').length).toBeGreaterThanOrEqual(6);
  });

  it('every scenario still means what it says (expected decision and flags match the rules engine)', () => {
    for (const s of SCENARIOS) {
      const e = evaluate(s.report, s.history ?? []);
      expect({ id: s.id, decision: e.decision, ruleIds: e.flags.map((f) => f.ruleId).sort() })
        .toEqual({ id: s.id, decision: s.expect.decision, ruleIds: [...s.expect.ruleIds].sort() });
    }
  });

  it('oracle (rule-based stand-in) passes every case', () => {
    const failed = CASES.filter((c) => !grade(demoExplain(inputFor(c)), inputFor(c), c.expect.ruleIds).pass).map((c) => c.caseId);
    expect(failed).toEqual([]);
  });

  it('null output fails every case', () => {
    expect(CASES.filter((c) => grade({}, inputFor(c), c.expect.ruleIds).pass)).toHaveLength(0);
  });

  const critical = CASES.find((c) => c.caseId === 'critical-k:patient')!;
  const normal = CASES.find((c) => c.caseId === 'normal-bmp:patient')!;
  const hemo = CASES.find((c) => c.caseId === 'hemolysed-k:patient')!;
  const good = (c: typeof critical) => demoExplain(inputFor(c));

  it('catches the specific failures it was built for', () => {
    const fail = (c: typeof critical, out: unknown) => grade(out, inputFor(c), c.expect.ruleIds).checks.filter((x) => !x.pass).map((x) => x.name);
    expect(fail(critical, { ...good(critical), urgent: false })).toContain('guardrails');
    expect(fail(hemo, { ...good(hemo), items: [{ ruleId: 'QC.K.compromised', explanation: 'Potassium looks high.' }], summary: 'See items.', headline: 'Part of the sample is unreliable.' })).toContain('mentions');
    expect(fail(normal, { ...good(normal), summary: 'This is concerning and abnormal.' })).toContain('calm-normal');
    expect(fail(critical, { ...good(critical), summary: 'Rule K.critical.high fired.' })).toContain('patient-safe');
    expect(fail(critical, { ...good(critical), sources: ['GUIDE.made-up'] })).toContain('sources');
  });
});
