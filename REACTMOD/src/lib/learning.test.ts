import { describe, expect, it } from 'vitest';
import { labCases } from '../data/mock';
import { evaluate } from './labRules';
import { ageBand, buildQuiz, DECISION_LABEL, type TeachingCase } from './learning';
import { buildQueue, laneOf } from './workQueue';
import type { LabItem } from './labApi';

const toItem = (i: number, reviews: LabItem['reviews'] = []): LabItem => {
  const c = labCases[i];
  return { key: c.report.id, title: c.title, story: c.story, report: c.report, evaluation: evaluate(c.report, c.history), historyCount: 0, reviews };
};
const toCase = (item: LabItem): TeachingCase => ({
  id: item.key, title: item.title, ageBand: ageBand(item.report.patient.ageYears), sex: item.report.patient.sex,
  decision: item.evaluation.decision, results: item.evaluation.normalized.map(({ analyte, value, unit }) => ({ analyte, value, unit })),
  flags: item.evaluation.flags, rulesetVersion: item.evaluation.rulesetVersion,
});

describe('work queue', () => {
  it('puts critical first and moves released reports to done', () => {
    const items = labCases.map((_, i) => toItem(i));
    const q = buildQueue(items);
    expect(q.critical.map((i) => i.key)).toEqual(['LAB-1003']);
    expect(q.recollect.map((i) => i.key).sort()).toEqual(['LAB-1002', 'LAB-1005']);
    expect(q.ready.map((i) => i.key)).toEqual(['LAB-1001']);
    const released = toItem(2, [{ action: 'clinician_called', note: '', by: 'x', at: '2026-12-18T09:00:00Z', callDetails: { called: 'Dr', at: '2026-12-18T09:00:00Z', readBack: true } }, { action: 'released', note: 'ok', by: 'x', at: '2026-12-18T09:05:00Z' }]);
    expect(laneOf(released)).toBe('done');
  });

  it('sorts held items after untouched ones in the same lane', () => {
    const held = { ...toItem(3, [{ action: 'held', note: '', by: 'x', at: '2026-12-18T09:00:00Z' }]), key: 'H' };
    const fresh = toItem(3);
    expect(buildQueue([held, fresh]).review.map((i) => i.key)).toEqual([fresh.key, 'H']);
  });
});

describe('learning hub', () => {
  it('age bands hide exact ages', () => {
    expect([ageBand(7), ageBand(61), ageBand(60), ageBand(93)]).toEqual(['under 18', '60–69', '60–69', '90+']);
  });

  it('builds a decision question and a driving-result question for the critical case', () => {
    const quiz = buildQuiz(toCase(toItem(2)));
    expect(quiz[0].options[quiz[0].answer]).toBe(DECISION_LABEL['critical-call']);
    expect(quiz[1].options[quiz[1].answer]).toBe('Potassium');
  });

  it('asks only the decision question when nothing is abnormal', () => {
    const quiz = buildQuiz(toCase(toItem(0)));
    expect(quiz).toHaveLength(1);
    expect(quiz[0].options[quiz[0].answer]).toBe(DECISION_LABEL['auto-verify']);
  });
});
