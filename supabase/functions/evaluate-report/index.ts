/**
 * POST /functions/v1/evaluate-report
 *   JSON:  { "labId": "<uuid>", "csv": "<csv text>" }   or   { "labId": "<uuid>", "reports": LabReport[] }
 *   CSV:   Content-Type: text/csv, body = CSV, query ?lab_id=<uuid>
 *
 * Stores patients/reports/results as the signed-in user (RLS: must be a verified member of the lab),
 * runs the Layer 1 rules engine with the patient's recent history, then stores the evaluation
 * (server-only, append-only). Returns one decision per report plus any per-row CSV errors.
 */
import { evaluate, parseLabCsv } from '../_shared/labRules/index.ts';
import type { CsvError, LabReport } from '../_shared/labRules/index.ts';
import { corsHeaders, isUuid, json, requireUser } from '../_shared/http.ts';

const MAX_REPORTS = 500;
const HISTORY_DAYS = 7;

interface StoredReport {
  id: string;
  external_report_id: string;
  age_years: number;
  hemolysis_index: number | null;
  lipemia_index: number | null;
  clotted: boolean | null;
  hours_to_processing: number | null;
  lab_results: { analyte: LabReport['results'][number]['analyte']; value: number; unit: string; collected_at: string }[];
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const caller = await requireUser(req);
  if (caller instanceof Response) return caller;
  const { userId, userClient, serviceClient } = caller;

  // ---- parse input ----
  let labId: unknown;
  let reports: LabReport[] = [];
  let errors: (CsvError | { report: string; message: string })[] = [];
  try {
    if ((req.headers.get('Content-Type') ?? '').includes('text/csv')) {
      labId = new URL(req.url).searchParams.get('lab_id');
      ({ reports, errors } = parseLabCsv(await req.text()));
    } else {
      const body = await req.json();
      labId = body.labId;
      if (typeof body.csv === 'string') ({ reports, errors } = parseLabCsv(body.csv));
      else if (Array.isArray(body.reports)) reports = body.reports;
      else return json({ error: 'Send "csv" or "reports"' }, 400);
    }
  } catch {
    return json({ error: 'Body could not be read' }, 400);
  }
  if (!isUuid(labId)) return json({ error: 'labId must be a UUID' }, 400);
  if (reports.length > MAX_REPORTS) return json({ error: `At most ${MAX_REPORTS} reports per request` }, 413);

  const imported = [];
  for (const report of reports) {
    // 1. patient (pseudonymous ref only)
    let { data: patient } = await userClient.from('patients').select('id, sex').eq('lab_id', labId).eq('external_ref', report.patient.id).maybeSingle();
    if (!patient) {
      const ins = await userClient.from('patients').insert({
        lab_id: labId, external_ref: report.patient.id, sex: report.patient.sex,
        duffy_null: report.patient.duffyNull ?? null, on_anticoagulant: report.patient.onAnticoagulant ?? false,
      }).select('id, sex').single();
      if (ins.error) { errors.push({ report: report.id, message: `patient: ${ins.error.message}` }); continue; }
      patient = ins.data;
    } else if (patient.sex !== report.patient.sex) {
      errors.push({ report: report.id, message: `patient ${report.patient.id} is stored as sex ${patient.sex}` });
      continue;
    }

    // 2. report + results, as the user (RLS enforces lab membership)
    const rep = await userClient.from('lab_reports').insert({
      lab_id: labId, patient_id: patient.id, external_report_id: report.id, age_years: report.patient.ageYears,
      hemolysis_index: report.sample.hemolysisIndex ?? null, lipemia_index: report.sample.lipemiaIndex ?? null,
      clotted: report.sample.clotted ?? null, hours_to_processing: report.sample.hoursToProcessing ?? null,
      source: 'csv', created_by: userId,
    }).select('id').single();
    if (rep.error) {
      errors.push({ report: report.id, message: rep.error.code === '23505' ? 'already imported' : rep.error.message });
      continue;
    }
    const res = await userClient.from('lab_results').insert(report.results.map((r) => ({
      report_id: rep.data.id, analyte: r.analyte, value: r.value, unit: r.unit, collected_at: r.collectedAt,
    })));
    if (res.error) { errors.push({ report: report.id, message: `results: ${res.error.message}` }); continue; }

    // 3. recent history for delta checks
    const since = new Date(Date.now() - HISTORY_DAYS * 864e5).toISOString();
    const hist = await userClient.from('lab_reports')
      .select('id, external_report_id, age_years, hemolysis_index, lipemia_index, clotted, hours_to_processing, lab_results(analyte, value, unit, collected_at)')
      .eq('patient_id', patient.id).neq('id', rep.data.id).gte('created_at', since)
      .returns<StoredReport[]>();
    const history: LabReport[] = (hist.data ?? []).map((h) => ({
      id: h.external_report_id, patient: report.patient, sample: {},
      results: h.lab_results.map((r) => ({ analyte: r.analyte, value: Number(r.value), unit: r.unit, collectedAt: r.collected_at })),
    }));

    // 4. Layer 1 decision, stored by the server (append-only)
    const evaluation = evaluate(report, history);
    const ev = await serviceClient.from('evaluations').insert({
      report_id: rep.data.id, ruleset_version: evaluation.rulesetVersion, decision: evaluation.decision,
      flags: evaluation.flags, normalized: evaluation.normalized,
    }).select('id').single();
    if (ev.error) { errors.push({ report: report.id, message: `evaluation: ${ev.error.message}` }); continue; }

    imported.push({ reportId: rep.data.id, externalReportId: report.id, evaluationId: ev.data.id, decision: evaluation.decision, flags: evaluation.flags });
  }

  return json({ imported, errors }, imported.length || !errors.length ? 200 : 422);
});
