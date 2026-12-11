import { ANALYTES } from './ruleset.ts';
import type { Analyte, LabReport, Sex } from './types.ts';

/**
 * CSV import for lab results: one row per result, rows sharing a report_id become one report.
 * Columns (header row required, order free, extra columns ignored):
 *   report_id, patient_ref, sex (F/M), age_years, analyte, value, unit, collected_at (ISO 8601)
 * Optional: duffy_null, on_anticoagulant (true/false/blank), hemolysis_index, lipemia_index,
 *           clotted (true/false), hours_to_processing
 * patient_ref must be the lab's own pseudonymous ID. Never put names or phone numbers in this file.
 */
export const CSV_REQUIRED = ['report_id', 'patient_ref', 'sex', 'age_years', 'analyte', 'value', 'unit', 'collected_at'] as const;

export interface CsvError {
  line: number;
  message: string;
}

export interface CsvImport {
  reports: LabReport[];
  errors: CsvError[];
}

/** Splits one CSV line, honouring double quotes ("a,b" and "" escapes). */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const bool = (v: string | undefined): boolean | undefined => {
  if (v === undefined || v === '') return undefined;
  const s = v.toLowerCase();
  if (['true', 'yes', '1', 'y'].includes(s)) return true;
  if (['false', 'no', '0', 'n'].includes(s)) return false;
  return undefined;
};
const num = (v: string | undefined): number | undefined => (v === undefined || v === '' ? undefined : Number(v));

type ReportFields = {
  hemolysisIndex?: number; lipemiaIndex?: number; clotted?: boolean; hoursToProcessing?: number;
  duffyNull?: boolean; onAnticoagulant?: boolean;
};

/** Fills blanks from a later row; returns an error message if a value contradicts an earlier row. */
function mergeReportFields(report: LabReport, f: ReportFields): string | null {
  const sample = report.sample as Record<string, unknown>;
  const patient = report.patient as unknown as Record<string, unknown>;
  const targets: [keyof ReportFields, Record<string, unknown>][] = [
    ['hemolysisIndex', sample], ['lipemiaIndex', sample], ['clotted', sample], ['hoursToProcessing', sample],
    ['duffyNull', patient], ['onAnticoagulant', patient],
  ];
  for (const [key, target] of targets) {
    const value = f[key];
    if (value === undefined) continue;
    if (target[key] === undefined) target[key] = value;
    else if (target[key] !== value) return `${key} is ${String(target[key])} on an earlier row but ${String(value)} here`;
  }
  return null;
}

export function parseLabCsv(text: string): CsvImport {
  const errors: CsvError[] = [];
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => l.trim() !== '');
  if (headerIdx === -1) return { reports: [], errors: [{ line: 1, message: 'File is empty.' }] };

  const header = splitCsvLine(lines[headerIdx]).map((h) => h.toLowerCase());
  const missing = CSV_REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) return { reports: [], errors: [{ line: headerIdx + 1, message: `Missing column(s): ${missing.join(', ')}.` }] };
  const col = (row: string[], name: string) => {
    const i = header.indexOf(name);
    return i === -1 ? undefined : row[i];
  };

  const byId = new Map<string, LabReport>();
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const lineNo = i + 1;
    if (lines[i].trim() === '') continue;
    const row = splitCsvLine(lines[i]);
    const reportId = col(row, 'report_id') ?? '';
    const patientRef = col(row, 'patient_ref') ?? '';
    const sex = (col(row, 'sex') ?? '').toUpperCase();
    const age = num(col(row, 'age_years'));
    const analyte = (col(row, 'analyte') ?? '').toUpperCase();
    const value = num(col(row, 'value'));
    const unit = col(row, 'unit') ?? '';
    const collectedAt = col(row, 'collected_at') ?? '';

    const problems: string[] = [];
    if (!reportId) problems.push('report_id is empty');
    if (!patientRef) problems.push('patient_ref is empty');
    if (sex !== 'F' && sex !== 'M') problems.push(`sex must be F or M (got "${sex}")`);
    if (age === undefined || !Number.isFinite(age) || age < 0 || age > 130) problems.push('age_years must be a number 0–130');
    if (!(analyte in ANALYTES)) problems.push(`unknown analyte "${analyte}" (expected ${Object.keys(ANALYTES).join(', ')})`);
    if (value === undefined || !Number.isFinite(value)) problems.push('value must be a number');
    if (Number.isNaN(Date.parse(collectedAt))) problems.push('collected_at must be an ISO date-time, e.g. 2026-12-01T08:30:00Z');
    if (problems.length) {
      errors.push({ line: lineNo, message: problems.join('; ') });
      continue;
    }

    let report = byId.get(reportId);
    if (!report) {
      report = {
        id: reportId,
        patient: {
          id: patientRef, sex: sex as Sex, ageYears: age as number,
          duffyNull: bool(col(row, 'duffy_null')), onAnticoagulant: bool(col(row, 'on_anticoagulant')),
        },
        sample: {
          hemolysisIndex: num(col(row, 'hemolysis_index')), lipemiaIndex: num(col(row, 'lipemia_index')),
          clotted: bool(col(row, 'clotted')), hoursToProcessing: num(col(row, 'hours_to_processing')),
        },
        results: [],
      };
      byId.set(reportId, report);
    } else if (report.patient.id !== patientRef) {
      errors.push({ line: lineNo, message: `report ${reportId} already belongs to patient ${report.patient.id}` });
      continue;
    } else {
      // Report-level fields may be filled on any row of the report: merge, but never let rows contradict.
      const merged = mergeReportFields(report, {
        hemolysisIndex: num(col(row, 'hemolysis_index')), lipemiaIndex: num(col(row, 'lipemia_index')),
        clotted: bool(col(row, 'clotted')), hoursToProcessing: num(col(row, 'hours_to_processing')),
        duffyNull: bool(col(row, 'duffy_null')), onAnticoagulant: bool(col(row, 'on_anticoagulant')),
      });
      if (merged) {
        errors.push({ line: lineNo, message: `report ${reportId}: ${merged}` });
        continue;
      }
    }
    if (report.results.some((r) => r.analyte === analyte)) {
      errors.push({ line: lineNo, message: `duplicate ${analyte} in report ${reportId}` });
      continue;
    }
    report.results.push({ analyte: analyte as Analyte, value: value as number, unit, collectedAt: new Date(collectedAt).toISOString() });
  }
  return { reports: [...byId.values()], errors };
}
