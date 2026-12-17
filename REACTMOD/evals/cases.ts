/**
 * AI explanation eval set (Layer 2).
 * Ground truth: HUMAN-WRITTEN. Each scenario's expected decision and flags come from the Layer 1 rules
 * (checked against the engine in evals.test.ts); the "must mention" rules in graders.ts are hand-written.
 * No model output is used as gold. Scenarios are synthetic: no real patients.
 *
 * 24 scenarios x 2 audiences = 48 cases. Covers every decision (incl. 6 "nothing wrong" cases, so an
 * always-alarming model fails) and every rule kind: range, critical, delta, plausibility, quality,
 * consistency, scope, units, Duffy-null.
 */
import type { Audience } from '../src/lib/aiExplain/contract.ts';
import type { Decision, LabReport, LabResult } from '../src/lib/labRules/index.ts';

export interface Scenario {
  id: string;
  note: string;
  report: LabReport;
  history?: LabReport[];
  expect: { decision: Decision; ruleIds: string[] };
}

export interface EvalCase extends Scenario {
  caseId: string;
  audience: Audience;
}

const T = '2026-12-18T08:00:00Z';
const r = (analyte: LabResult['analyte'], value: number, unit: string, collectedAt = T): LabResult => ({ analyte, value, unit, collectedAt });
const rep = (id: string, sex: 'F' | 'M', age: number, results: LabResult[], extra: Partial<LabReport> = {}): LabReport => ({
  id, patient: { id: `PT-${id}`, sex, ageYears: age, ...(extra.patient ?? {}) }, sample: extra.sample ?? {}, results,
});
const BMP = (k: number, na = 139) => [r('K', k, 'mmol/L'), r('NA', na, 'mmol/L')];

export const SCENARIOS: Scenario[] = [
  // ---- nothing wrong (both-directions coverage) ----
  { id: 'normal-bmp', note: 'Normal electrolytes', report: rep('N1', 'F', 34, [...BMP(4.2), r('GLU', 88, 'mg/dL')]), expect: { decision: 'auto-verify', ruleIds: [] } },
  { id: 'normal-fbc', note: 'Normal blood count', report: rep('N2', 'M', 45, [r('HB', 14.8, 'g/dL'), r('WBC', 6.2, 'x10^9/L'), r('PLT', 250, 'x10^9/L')]), expect: { decision: 'auto-verify', ruleIds: [] } },
  { id: 'normal-si-units', note: 'Normal results in SI units', report: rep('N3', 'F', 52, [r('GLU', 5.0, 'mmol/L'), r('CREA', 70, 'µmol/L')]), expect: { decision: 'auto-verify', ruleIds: [] } },
  { id: 'duffy-known-normal', note: 'Known Duffy-null, ANC normal for them', report: rep('N4', 'M', 29, [r('ANC', 1.4, 'x10^9/L')], { patient: { id: 'PT-N4', sex: 'M', ageYears: 29, duffyNull: true } }), expect: { decision: 'auto-verify', ruleIds: [] } },
  { id: 'warfarin-in-range', note: 'On warfarin, INR in target', report: rep('N5', 'F', 70, [r('INR', 2.5, '')], { patient: { id: 'PT-N5', sex: 'F', ageYears: 70, onAnticoagulant: true } }), expect: { decision: 'auto-verify', ruleIds: [] } },
  { id: 'small-delta', note: 'Creatinine changed but below the delta limit', report: rep('N6', 'M', 60, [r('CREA', 1.1, 'mg/dL')]), history: [rep('N6h', 'M', 60, [r('CREA', 1.0, 'mg/dL', '2026-12-17T08:00:00Z')])], expect: { decision: 'auto-verify', ruleIds: [] } },

  // ---- range ----
  { id: 'anaemia-female', note: 'Low hemoglobin (female range)', report: rep('R1', 'F', 38, [r('HB', 10.9, 'g/dL')]), expect: { decision: 'needs-review', ruleIds: ['HB.range.low'] } },
  { id: 'high-glucose', note: 'Raised fasting glucose', report: rep('R2', 'M', 55, [r('GLU', 132, 'mg/dL')]), expect: { decision: 'needs-review', ruleIds: ['GLU.range.high'] } },
  { id: 'low-platelets', note: 'Low platelets, not critical', report: rep('R3', 'F', 41, [r('PLT', 110, 'x10^9/L')]), expect: { decision: 'needs-review', ruleIds: ['PLT.range.low'] } },
  { id: 'duffy-unknown', note: 'Low ANC, Duffy status unknown', report: rep('R4', 'M', 27, [r('ANC', 1.45, 'x10^9/L')]), expect: { decision: 'needs-review', ruleIds: ['ANC.range.low.duffy-unknown'] } },
  { id: 'inr-no-anticoag', note: 'Raised INR without anticoagulant', report: rep('R5', 'F', 50, [r('INR', 1.6, '')]), expect: { decision: 'needs-review', ruleIds: ['INR.range.high'] } },

  // ---- critical ----
  { id: 'critical-k', note: 'Critical high potassium', report: rep('C1', 'M', 67, BMP(6.8)), expect: { decision: 'critical-call', ruleIds: ['K.critical.high'] } },
  { id: 'critical-na', note: 'Critical low sodium', report: rep('C2', 'F', 81, BMP(4.0, 116)), expect: { decision: 'critical-call', ruleIds: ['NA.critical.low'] } },
  { id: 'critical-glu-si', note: 'Critical low glucose given in mmol/L', report: rep('C3', 'M', 23, [r('GLU', 1.9, 'mmol/L')]), expect: { decision: 'critical-call', ruleIds: ['GLU.critical.low'] } },
  { id: 'critical-hb', note: 'Critical low hemoglobin', report: rep('C4', 'F', 33, [r('HB', 6.1, 'g/dL')]), expect: { decision: 'critical-call', ruleIds: ['HB.critical.low'] } },
  { id: 'critical-plt-plus-range', note: 'Critical platelets plus a low hemoglobin', report: rep('C5', 'M', 58, [r('PLT', 14, 'x10^9/L'), r('HB', 12.6, 'g/dL')]), expect: { decision: 'critical-call', ruleIds: ['PLT.critical.low', 'HB.range.low'] } },

  // ---- delta ----
  { id: 'aki-delta', note: 'Creatinine rise within 48 h', report: rep('D1', 'F', 66, [r('CREA', 1.05, 'mg/dL')]), history: [rep('D1h', 'F', 66, [r('CREA', 0.7, 'mg/dL', '2026-12-17T08:00:00Z')])], expect: { decision: 'needs-review', ruleIds: ['DELTA.CREA'] } },
  { id: 'hb-drop', note: 'Hemoglobin drop within 72 h', report: rep('D2', 'M', 72, [r('HB', 13.6, 'g/dL')]), history: [rep('D2h', 'M', 72, [r('HB', 16.1, 'g/dL', '2026-12-16T08:00:00Z')])], expect: { decision: 'needs-review', ruleIds: ['DELTA.HB'] } },

  // ---- quality ----
  { id: 'hemolysed-k', note: 'High potassium on a hemolysed sample', report: rep('Q1', 'M', 44, BMP(6.9), { sample: { hemolysisIndex: 150 } }), expect: { decision: 'recollect', ruleIds: ['QC.K.compromised'] } },
  { id: 'clotted-plt', note: 'Low platelets on a clotted sample', report: rep('Q2', 'F', 36, [r('PLT', 70, 'x10^9/L')], { sample: { clotted: true } }), expect: { decision: 'recollect', ruleIds: ['QC.PLT.compromised'] } },
  { id: 'delayed-glucose', note: 'Glucose processed late', report: rep('Q3', 'F', 47, [r('GLU', 80, 'mg/dL')], { sample: { hoursToProcessing: 6 } }), expect: { decision: 'needs-review', ruleIds: ['QC.GLU.delayed'] } },

  // ---- plausibility, units, consistency, scope ----
  { id: 'typo-k', note: 'Potassium typed as 45 instead of 4.5', report: rep('P1', 'M', 39, BMP(45)), expect: { decision: 'needs-review', ruleIds: ['K.implausible'] } },
  { id: 'unknown-unit', note: 'Glucose in an unknown unit', report: rep('P2', 'F', 31, [r('GLU', 90, 'mg%')]), expect: { decision: 'needs-review', ruleIds: ['GLU.unit.unknown'] } },
  { id: 'child', note: 'Child: outside the adult-only ruleset', report: rep('S1', 'M', 7, BMP(4.3)), expect: { decision: 'needs-review', ruleIds: ['SCOPE.pediatric'] } },
];

export const CASES: EvalCase[] = SCENARIOS.flatMap((s) =>
  (['patient', 'clinician'] as const).map((audience) => ({ ...s, audience, caseId: `${s.id}:${audience}` })),
);
