/**
 * POST /functions/v1/evaluate-report
 *   JSON:  { "labId": "<uuid>", "csv": "<csv text>" }   or   { "labId": "<uuid>", "reports": LabReport[] }
 *   CSV:   Content-Type: text/csv, body = CSV, query ?lab_id=<uuid>
 *
 * Stores patient + report + results atomically as the signed-in user (RPC import_lab_report; RLS: must be a
 * verified member of the lab), runs the Layer 1 rules engine with the patient's recent history, then stores
 * the evaluation (server-only, append-only). A report that was stored but never evaluated (interrupted request)
 * is re-evaluated from its stored results on retry. Returns one decision per report plus per-row errors.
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

function fromStored(h: StoredReport, patient: LabReport['patient']): LabReport {
  return {
    id: h.external_report_id,
    patient: { ...patient, ageYears: Number(h.age_years) },
    sample: {
      hemolysisIndex: h.hemolysis_index ?? undefined, lipemiaIndex: h.lipemia_index ?? undefined,
      clotted: h.clotted ?? undefined, hoursToProcessing: h.hours_to_processing ?? undefined,
    },
    results: h.lab_results.map((r) => ({ analyte: r.analyte, value: Number(r.value), unit: r.unit, collectedAt: r.collected_at })),
  };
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
    // 1. patient + report + results in ONE transaction, as the user (RLS enforces lab membership)
    const rpc = await userClient.rpc('import_lab_report', { p_lab_id: labId, p_report: report });
    if (rpc.error) { errors.push({ report: report.id, message: rpc.error.message }); continue; }
    const { report_id: reportId, patient_id: patientId, created } = rpc.data as { report_id: string; patient_id: string; created: boolean };

    let toEvaluate: LabReport = report;
    if (!created) {
      // Already stored. If it already has a decision, it's a duplicate. If not, a previous request
      // stopped half-way: re-evaluate from the STORED results (not the resent ones).
      const existing = await userClient.from('evaluations').select('id').eq('report_id', reportId).limit(1);
      if (existing.data?.length) { errors.push({ report: report.id, message: 'already imported' }); continue; }
      const stored = await userClient.from('lab_reports')
        .select('id, external_report_id, age_years, hemolysis_index, lipemia_index, clotted, hours_to_processing, lab_results(analyte, value, unit, collected_at)')
        .eq('id', reportId).single<StoredReport>();
      if (stored.error) { errors.push({ report: report.id, message: stored.error.message }); continue; }
      toEvaluate = fromStored(stored.data, report.patient);
    }

    // 2. recent history for delta checks
    const since = new Date(Date.now() - HISTORY_DAYS * 864e5).toISOString();
    const hist = await userClient.from('lab_reports')
      .select('id, external_report_id, age_years, hemolysis_index, lipemia_index, clotted, hours_to_processing, lab_results(analyte, value, unit, collected_at)')
      .eq('patient_id', patientId).neq('id', reportId).gte('created_at', since)
      .returns<StoredReport[]>();
    const history = (hist.data ?? []).map((h) => fromStored(h, report.patient));

    // 3. Layer 1 decision, stored by the server (append-only)
    const evaluation = evaluate(toEvaluate, history);
    const ev = await serviceClient.from('evaluations').insert({
      report_id: reportId, ruleset_version: evaluation.rulesetVersion, decision: evaluation.decision,
      flags: evaluation.flags, normalized: evaluation.normalized,
    }).select('id').single();
    if (ev.error) { errors.push({ report: report.id, message: `evaluation: ${ev.error.message} (retry this report to finish it)` }); continue; }

    imported.push({ reportId, externalReportId: report.id, evaluationId: ev.data.id, decision: evaluation.decision, flags: evaluation.flags, recovered: !created });
  }

  return json({ imported, errors }, imported.length || !errors.length ? 200 : 422);
});
