/**
 * Learning Hub: verified, released lab cases become de-identified teaching cases with a short quiz.
 * The database copies only an age band, sex, values and flags (publish_teaching_case); the demo uses
 * the same shape built from sample cases.
 */
import { ANALYTES, type Analyte, type Decision } from './labRules';

export interface TeachingCase {
  id: string;
  title: string;
  ageBand: string;
  sex: 'F' | 'M';
  decision: Decision;
  results: { analyte: Analyte; value: number; unit: string }[];
  flags: { ruleId: string; kind: string; severity: string; message: string; evidence: string; action: string }[];
  rulesetVersion: string;
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  answer: number;
  explanation: string;
}

export const DECISION_LABEL: Record<Decision, string> = {
  'auto-verify': 'Release: all rules passed',
  'needs-review': 'Hold for a qualified reviewer',
  recollect: 'Request a new sample',
  'critical-call': 'Phone the clinician now',
};
const ORDER: Decision[] = ['auto-verify', 'needs-review', 'recollect', 'critical-call'];

export function ageBand(age: number): string {
  if (age < 18) return 'under 18';
  if (age >= 90) return '90+';
  const lo = Math.floor(age / 10) * 10;
  return `${lo}–${lo + 9}`;
}

/** Deterministic quiz: 1) what should the lab do? 2) which result drives it (if any flag names a test)? */
export function buildQuiz(tc: TeachingCase): QuizQuestion[] {
  const why = tc.flags.length ? tc.flags.map((f) => f.message).join(' ') : 'Every result was inside its reference range and no rule fired.';
  const questions: QuizQuestion[] = [
    {
      id: `${tc.id}:decision`,
      prompt: 'What should the lab do with this report?',
      options: ORDER.map((d) => DECISION_LABEL[d]),
      answer: ORDER.indexOf(tc.decision),
      explanation: why,
    },
  ];
  const key = tc.flags.find((f) => f.severity === 'critical') ?? tc.flags.find((f) => /^[A-Z]+\./.test(f.ruleId) && !f.ruleId.startsWith('SCOPE.'));
  const keyAnalyte = key ? (key.ruleId.startsWith('QC.') || key.ruleId.startsWith('DELTA.') ? key.ruleId.split('.')[1] : key.ruleId.split('.')[0]) as Analyte : null;
  const tested = [...new Set(tc.results.map((r) => r.analyte))];
  if (keyAnalyte && keyAnalyte in ANALYTES && tested.length > 1) {
    const options = tested.map((a) => ANALYTES[a].name);
    questions.push({
      id: `${tc.id}:analyte`,
      prompt: 'Which result is driving that decision?',
      options,
      answer: tested.indexOf(keyAnalyte),
      explanation: key!.message,
    });
  }
  return questions;
}
