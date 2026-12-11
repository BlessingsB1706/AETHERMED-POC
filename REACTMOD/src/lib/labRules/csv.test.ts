import { describe, expect, it } from 'vitest';
import { parseLabCsv, splitCsvLine } from './csv.ts';
import { evaluate, RULESET_VERSION } from './index';

const HEADER = 'report_id,patient_ref,sex,age_years,analyte,value,unit,collected_at,hemolysis_index';

describe('CSV import', () => {
  it('groups rows into reports and parses optional sample fields', () => {
    const { reports, errors } = parseLabCsv(
      [HEADER, 'R1,P1,F,34,K,4.2,mmol/L,2026-12-01T08:00:00Z,120', 'R1,P1,F,34,NA,139,mmol/L,2026-12-01T08:00:00Z,120', 'R2,P2,m,51,GLU,6.1,mmol/L,2026-12-01T09:00:00Z,'].join('\n'),
    );
    expect(errors).toEqual([]);
    expect(reports).toHaveLength(2);
    expect(reports[0].results).toHaveLength(2);
    expect(reports[0].sample.hemolysisIndex).toBe(120);
    expect(reports[1].patient.sex).toBe('M');
    expect(evaluate(reports[0]).decision).toBe('recollect'); // hemolysed K
  });

  it('reports bad rows with line numbers and keeps the good ones', () => {
    const { reports, errors } = parseLabCsv([HEADER, 'R1,P1,X,34,K,4.2,mmol/L,2026-12-01T08:00:00Z,', 'R2,P2,F,30,ZZZ,1,mmol/L,not-a-date,', 'R3,P3,F,30,K,4.0,mmol/L,2026-12-01T08:00:00Z,'].join('\r\n'));
    expect(reports.map((r) => r.id)).toEqual(['R3']);
    expect(errors.map((e) => e.line)).toEqual([2, 3]);
    expect(errors[1].message).toMatch(/unknown analyte/);
    expect(errors[1].message).toMatch(/collected_at/);
  });

  it('rejects files missing required columns', () => {
    expect(parseLabCsv('report_id,value\nR1,4').errors[0].message).toMatch(/Missing column/);
  });

  it('rejects duplicates and a report switching patient', () => {
    const { errors } = parseLabCsv([HEADER, 'R1,P1,F,34,K,4.2,mmol/L,2026-12-01T08:00:00Z,', 'R1,P1,F,34,K,4.3,mmol/L,2026-12-01T08:00:00Z,', 'R1,P9,F,34,NA,140,mmol/L,2026-12-01T08:00:00Z,'].join('\n'));
    expect(errors.map((e) => e.message)).toEqual([expect.stringMatching(/duplicate K/), expect.stringMatching(/already belongs/)]);
  });

  it('handles quoted fields and a UTF-8 BOM', () => {
    expect(splitCsvLine('"a,b",c,"say ""hi"""')).toEqual(['a,b', 'c', 'say "hi"']);
    expect(parseLabCsv('﻿' + HEADER + '\nR1,P1,F,34,K,4.2,mmol/L,2026-12-01T08:00:00Z,').reports).toHaveLength(1);
  });

  it('merges report-level fields given on any row, and rejects contradictions', () => {
    const H = 'report_id,patient_ref,sex,age_years,analyte,value,unit,collected_at,hours_to_processing,on_anticoagulant';
    const ok = parseLabCsv([H, 'R1,P1,F,58,INR,2.6,,2026-12-10T12:00:00Z,,true', 'R1,P1,F,58,GLU,90,mg/dL,2026-12-10T12:00:00Z,5,true'].join('\n'));
    expect(ok.errors).toEqual([]);
    expect(ok.reports[0].sample.hoursToProcessing).toBe(5);
    expect(evaluate(ok.reports[0]).flags.map((f) => f.ruleId)).toContain('QC.GLU.delayed');
    const bad = parseLabCsv([H, 'R1,P1,F,58,INR,2.6,,2026-12-10T12:00:00Z,2,true', 'R1,P1,F,58,GLU,90,mg/dL,2026-12-10T12:00:00Z,5,true'].join('\n'));
    expect(bad.errors[0].message).toMatch(/hoursToProcessing is 2 on an earlier row but 5/);
  });

  it('ruleset version follows the YYYY.MM-label.N format', () => {
    expect(RULESET_VERSION).toMatch(/^\d{4}\.\d{2}-[a-z]+\.\d+$/);
  });
});
