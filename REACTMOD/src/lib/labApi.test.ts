import { describe, expect, it } from 'vitest';
import { demoLabApi, rowsToItems, type EvaluationRow } from './labApi';

const row = (id: string, at: string, decision: EvaluationRow['decision'], reviews: EvaluationRow['review_actions'] = []): EvaluationRow => ({
  id, decision, flags: [], normalized: [{ analyte: 'K', value: 6.6, unit: 'mmol/L', collectedAt: '2026-12-18T08:00:00Z' }],
  ruleset_version: '2026.12-demo.2', evaluated_at: at,
  lab_reports: {
    id: 'rep-1', external_report_id: 'R-1', age_years: '61.00', hemolysis_index: 12, lipemia_index: null, clotted: null, hours_to_processing: null,
    created_at: '2026-12-18T08:05:00Z',
    patients: { external_ref: 'P-1', sex: 'F', duffy_null: null, on_anticoagulant: true },
    lab_results: [{ analyte: 'K', value: '6.6', unit: 'mmol/L', collected_at: '2026-12-18T08:00:00Z' }],
  },
  review_actions: reviews,
});

describe('live row mapping', () => {
  it('keeps only the latest evaluation per report and uses the STORED decision', () => {
    const items = rowsToItems([row('e1', '2026-12-18T08:06:00Z', 'needs-review'), row('e2', '2026-12-18T09:00:00Z', 'critical-call')]);
    expect(items).toHaveLength(1);
    expect(items[0].evaluationId).toBe('e2');
    expect(items[0].evaluation.decision).toBe('critical-call');
  });

  it('converts numeric strings and nulls, and orders reviews with call details', () => {
    const [item] = rowsToItems([row('e1', '2026-12-18T08:06:00Z', 'critical-call', [
      { action: 'released', note: 'ok', call_details: null, created_at: '2026-12-18T10:00:00Z', profiles: null },
      { action: 'clinician_called', note: '', call_details: { called: 'Dr B', at: '2026-12-18T09:30:00Z', read_back: true }, created_at: '2026-12-18T09:31:00Z', profiles: { full_name: 'Ada' } },
    ])]);
    expect(item.report.patient.ageYears).toBe(61);
    expect(item.report.patient.duffyNull).toBeUndefined();
    expect(item.report.results[0].value).toBe(6.6);
    expect(item.reviews.map((r) => r.action)).toEqual(['clinician_called', 'released']);
    expect(item.reviews[0]).toMatchObject({ by: 'Ada', callDetails: { called: 'Dr B', readBack: true } });
    expect(item.reviews[1].by).toBe('Colleague');
  });
});

describe('demo lab api', () => {
  it('lists the sample cases and imports CSV with line-numbered errors', async () => {
    const before = await demoLabApi.listItems('demo-lab');
    expect(before.length).toBeGreaterThanOrEqual(5);
    const out = await demoLabApi.importCsv('demo-lab', 'report_id,patient_ref,sex,age_years,analyte,value,unit,collected_at\nT-1,P,F,30,K,4,mmol/L,2026-12-18T08:00:00Z\nT-2,P,X,30,K,4,mmol/L,2026-12-18T08:00:00Z', 't.csv');
    expect(out).toEqual({ added: 1, errors: [expect.stringMatching(/^Line 3: sex/)] });
    expect((await demoLabApi.importCsv('demo-lab', 'report_id,patient_ref,sex,age_years,analyte,value,unit,collected_at\nT-1,P,F,30,K,4,mmol/L,2026-12-18T08:00:00Z', 't.csv')).errors).toEqual(['T-1: already imported']);
  });

  it('refuses a review the rules forbid', async () => {
    const [critical] = (await demoLabApi.listItems('demo-lab')).filter((i) => i.evaluation.decision === 'critical-call');
    expect(await demoLabApi.addReview(critical, { action: 'released', note: 'x', by: 'me', at: '2026-12-18T10:00:00Z' }, 'me')).toMatch(/Document the clinician call/);
  });
});
