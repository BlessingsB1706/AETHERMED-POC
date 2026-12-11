import { describe, expect, it } from 'vitest';
import { labCases } from '../../data/mock';
import { evaluate } from '../labRules/index.ts';
import { buildExplainInput, checkExplanation, demoExplain, EXPLANATION_SCHEMA, LIBRARY, SYSTEM_PROMPT, type Explanation } from './contract.ts';

const critical = labCases[2];
const evalCritical = evaluate(critical.report, critical.history);
const inputCritical = buildExplainInput(critical.report, evalCritical, 'patient');

describe('AI explanation contract', () => {
  it('sends no patient or report identifiers to the AI', () => {
    const json = JSON.stringify(inputCritical);
    expect(json).not.toContain(critical.report.id);
    expect(json).not.toContain(critical.report.patient.id);
    expect(inputCritical.flags.map((f) => f.ruleId)).toEqual(evalCritical.flags.map((f) => f.ruleId));
  });

  it('keeps the system prompt stable (cacheable) and includes the library', () => {
    expect(SYSTEM_PROMPT).toContain(LIBRARY);
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}T/); // no timestamps that would break caching
    expect(EXPLANATION_SCHEMA.required).toContain('items');
  });

  it('demo explanations always pass the guardrails, for every sample case', () => {
    for (const c of labCases) {
      const input = buildExplainInput(c.report, evaluate(c.report, c.history), 'patient');
      expect(checkExplanation(demoExplain(input), input)).toMatchObject({ ok: true });
    }
  });

  const good: Explanation = demoExplain(inputCritical);

  it('rejects a critical result not marked urgent', () => {
    expect(checkExplanation({ ...good, urgent: false }, inputCritical).problems).toContain('critical result not marked urgent');
  });

  it('rejects missing and invented flags', () => {
    const items = [...good.items.slice(1), { ruleId: 'MADE.UP', explanation: 'x' }];
    const r = checkExplanation({ ...good, items }, inputCritical);
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/flags not explained/);
    expect(r.problems.join(' ')).toMatch(/invented flags: MADE.UP/);
  });

  it('rejects diagnosis claims and medication advice', () => {
    expect(checkExplanation({ ...good, summary: 'You have kidney failure.' }, inputCritical).problems).toContain('contains a diagnosis claim');
    expect(checkExplanation({ ...good, nextSteps: ['Stop taking warfarin today.'] }, inputCritical).problems).toContain('contains medication advice');
  });

  it('rejects malformed output', () => {
    expect(checkExplanation(null, inputCritical).ok).toBe(false);
    expect(checkExplanation({ headline: 'x' }, inputCritical).ok).toBe(false);
  });
});
