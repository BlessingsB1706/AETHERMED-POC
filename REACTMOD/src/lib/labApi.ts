/**
 * Lab data access, one interface for both modes:
 *  - demoLabApi: sample cases evaluated in the browser (the POC).
 *  - liveLabApi: Supabase. Shows the decision STORED by the server (never re-computed here),
 *    imports via the evaluate-report function, writes sign-offs to review_actions (the database
 *    enforces the rules), and explains via the ai-explain function.
 */
import { FunctionsHttpError } from '@supabase/supabase-js';
import { labCases } from '../data/mock';
import { buildExplainInput, checkExplanation, demoExplain, type Audience, type CheckResult } from './aiExplain/contract';
import { APP_MODE } from './config';
import { ageBand, type TeachingCase } from './learning';
import {
  evaluate, parseLabCsv, reviewStatus, validateReviewAction,
  type Analyte, type Decision, type Evaluation, type Flag, type LabReport, type LabResult, type ReviewAction, type ReviewEntry,
} from './labRules';
import { supabase } from './supabase';

export interface Lab { id: string; name: string }

export interface LabItem {
  key: string;
  title: string;
  story: string;
  report: LabReport;
  evaluation: Evaluation;
  /** Database id of the evaluation (live mode). */
  evaluationId?: string;
  /** Earlier reports used for delta checks (demo mode; live deltas are already in the stored flags). */
  historyCount: number;
  reviews: ReviewEntry[];
}

export interface ImportOutcome { added: number; errors: string[] }

export interface LabApi {
  mode: 'demo' | 'live';
  listLabs(): Promise<Lab[]>;
  listItems(labId: string): Promise<LabItem[]>;
  importCsv(labId: string, csv: string, fileName: string): Promise<ImportOutcome>;
  /** Returns an error message, or null when saved. */
  addReview(item: LabItem, entry: ReviewEntry, reviewerId: string): Promise<string | null>;
  explain(item: LabItem, audience: Audience): Promise<CheckResult>;
  /** Single-use code (valid 7 days) the patient enters to see their released results. */
  createPatientCode(item: LabItem): Promise<{ code?: string; error?: string }>;
  /** Shares a RELEASED case, de-identified, to the Learning Hub. */
  publishTeachingCase(item: LabItem, title: string): Promise<string | null>;
}

// ---------------------------------------------------------------- demo

const demoImported: LabItem[] = [];
/** Demo session memory: sign-offs, patient codes and teaching cases survive page changes until reload. */
export const demoStore = {
  reviews: {} as Record<string, ReviewEntry[]>,
  codes: {} as Record<string, string>, // code -> item key
  linked: new Set<string>(),            // item keys linked to the demo patient
  teaching: [] as TeachingCase[],
};
const withReviews = (i: LabItem): LabItem => ({ ...i, reviews: demoStore.reviews[i.key] ?? [] });
const demoItem = (key: string, title: string, story: string, report: LabReport, history: LabReport[]): LabItem => ({
  key, title, story, report, evaluation: evaluate(report, history), historyCount: history.length, reviews: [],
});

export const demoLabApi: LabApi = {
  mode: 'demo',
  async listLabs() {
    return [{ id: 'demo-lab', name: 'Demo Lab (Lagos)' }];
  },
  async listItems() {
    return [...labCases.map((c) => demoItem(c.report.id, c.title, c.story, c.report, c.history)), ...demoImported].map(withReviews);
  },
  async importCsv(_labId, csv, fileName) {
    const { reports, errors } = parseLabCsv(csv);
    let added = 0;
    const errs = errors.map((e) => `Line ${e.line}: ${e.message}`);
    for (const r of reports) {
      if (demoImported.some((i) => i.key === r.id)) { errs.push(`${r.id}: already imported`); continue; }
      demoImported.push(demoItem(r.id, `CSV ${r.id}`, `Imported from ${fileName}.`, r, []));
      added++;
    }
    return { added, errors: errs };
  },
  async addReview(item, entry) {
    const history = demoStore.reviews[item.key] ?? [];
    const err = validateReviewAction(item.evaluation.decision, history, entry);
    if (!err) demoStore.reviews[item.key] = [...history, entry];
    return err;
  },
  async explain(item, audience) {
    const input = buildExplainInput(item.report, item.evaluation, audience);
    return checkExplanation(demoExplain(input), input);
  },
  async createPatientCode(item) {
    const hex = Array.from({ length: 12 }, () => '0123456789ABCDEF'[Math.floor(Math.random() * 16)]).join('');
    const code = `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8)}`;
    demoStore.codes[code] = item.key;
    return { code };
  },
  async publishTeachingCase(item, title) {
    if (reviewStatus(demoStore.reviews[item.key] ?? []) !== 'released') return 'Only released cases can be shared for teaching.';
    if (demoStore.teaching.some((t) => t.id === item.key)) return 'This case is already in the Learning Hub.';
    demoStore.teaching.push(toTeachingCase(item, title));
    return null;
  },
};

/** De-identified teaching copy (mirrors publish_teaching_case in the database). */
export function toTeachingCase(item: LabItem, title: string): TeachingCase {
  return {
    id: item.key, title, ageBand: ageBand(item.report.patient.ageYears), sex: item.report.patient.sex,
    decision: item.evaluation.decision,
    results: item.evaluation.normalized.map(({ analyte, value, unit }) => ({ analyte, value, unit })),
    flags: item.evaluation.flags.map(({ ruleId, kind, severity, message, evidence, action }) => ({ ruleId, kind, severity, message, evidence, action })),
    rulesetVersion: item.evaluation.rulesetVersion,
  };
}

// ---------------------------------------------------------------- live

export interface EvaluationRow {
  id: string;
  decision: Decision;
  flags: Flag[];
  normalized: LabResult[];
  ruleset_version: string;
  evaluated_at: string;
  lab_reports: {
    id: string;
    external_report_id: string;
    age_years: number | string;
    hemolysis_index: number | null;
    lipemia_index: number | null;
    clotted: boolean | null;
    hours_to_processing: number | null;
    created_at: string;
    patients: { external_ref: string; sex: 'F' | 'M'; duffy_null: boolean | null; on_anticoagulant: boolean };
    lab_results: { analyte: Analyte; value: number | string; unit: string; collected_at: string }[];
  };
  review_actions: {
    action: ReviewAction;
    note: string;
    call_details: { called?: string; at?: string; read_back?: boolean } | null;
    created_at: string;
    profiles: { full_name: string } | null;
  }[];
}

/** Pure mapping from database rows to page items: latest evaluation per report, reviews in order. */
export function rowsToItems(rows: EvaluationRow[]): LabItem[] {
  const latest = new Map<string, EvaluationRow>();
  for (const r of rows) {
    const prev = latest.get(r.lab_reports.id);
    if (!prev || r.evaluated_at > prev.evaluated_at) latest.set(r.lab_reports.id, r);
  }
  return [...latest.values()]
    .sort((a, b) => b.evaluated_at.localeCompare(a.evaluated_at))
    .map((r) => {
      const rep = r.lab_reports;
      const report: LabReport = {
        id: rep.external_report_id,
        patient: {
          id: rep.patients.external_ref, sex: rep.patients.sex, ageYears: Number(rep.age_years),
          duffyNull: rep.patients.duffy_null ?? undefined, onAnticoagulant: rep.patients.on_anticoagulant,
        },
        sample: {
          hemolysisIndex: rep.hemolysis_index ?? undefined, lipemiaIndex: rep.lipemia_index ?? undefined,
          clotted: rep.clotted ?? undefined, hoursToProcessing: rep.hours_to_processing ?? undefined,
        },
        results: rep.lab_results.map((x) => ({ analyte: x.analyte, value: Number(x.value), unit: x.unit, collectedAt: x.collected_at })),
      };
      const reviews: ReviewEntry[] = [...r.review_actions]
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((a) => ({
          action: a.action, note: a.note, by: a.profiles?.full_name || 'Colleague', at: a.created_at,
          callDetails: a.call_details ? { called: a.call_details.called ?? '', at: a.call_details.at ?? a.created_at, readBack: a.call_details.read_back === true } : undefined,
        }));
      return {
        key: rep.id,
        title: rep.external_report_id,
        story: `Patient ${rep.patients.external_ref} · imported ${new Date(rep.created_at).toLocaleString()}`,
        report,
        evaluation: { reportId: rep.external_report_id, rulesetVersion: r.ruleset_version, decision: r.decision, flags: r.flags, normalized: r.normalized },
        evaluationId: r.id,
        historyCount: 0,
        reviews,
      };
    });
}

/** Reads the JSON body of a non-2xx function response. */
async function functionError(error: unknown): Promise<{ error?: string; problems?: string[]; errors?: { line?: number; report?: string; message: string }[] }> {
  if (error instanceof FunctionsHttpError) {
    try { return await error.context.json(); } catch { /* fall through */ }
  }
  return { error: error instanceof Error ? error.message : 'Request failed' };
}

const db = () => {
  if (!supabase) throw new Error('Live mode is not configured.');
  return supabase;
};

export const liveLabApi: LabApi = {
  mode: 'live',
  async listLabs() {
    const { data, error } = await db().rpc('my_labs');
    if (error) throw new Error(error.message);
    return (data as { lab_id: string; name: string }[]).map((l) => ({ id: l.lab_id, name: l.name }));
  },
  async listItems(labId) {
    const { data, error } = await db()
      .from('evaluations')
      .select(`id, decision, flags, normalized, ruleset_version, evaluated_at,
        lab_reports!inner(id, lab_id, external_report_id, age_years, hemolysis_index, lipemia_index, clotted, hours_to_processing, created_at,
          patients(external_ref, sex, duffy_null, on_anticoagulant),
          lab_results(analyte, value, unit, collected_at)),
        review_actions(action, note, call_details, created_at, profiles(full_name))`)
      .eq('lab_reports.lab_id', labId)
      .order('evaluated_at', { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return rowsToItems((data ?? []) as unknown as EvaluationRow[]);
  },
  async importCsv(labId, csv) {
    const { data, error } = await db().functions.invoke('evaluate-report', { body: { labId, csv } });
    const body: Awaited<ReturnType<typeof functionError>> = error ? await functionError(error) : (data as { errors: { line?: number; report?: string; message: string }[] });
    const errors = (body.errors ?? []).map((e) => (e.line ? `Line ${e.line}: ${e.message}` : `${e.report}: ${e.message}`));
    if (error && !errors.length) errors.push(body.error ?? 'Import failed');
    return { added: error ? 0 : (data as { imported: unknown[] }).imported.length, errors };
  },
  async addReview(item, entry, reviewerId) {
    // The UI already checked validateReviewAction; the database trigger checks again and has the final say.
    const local = validateReviewAction(item.evaluation.decision, item.reviews, entry);
    if (local) return local;
    const { error } = await db().from('review_actions').insert({
      evaluation_id: item.evaluationId, reviewer_id: reviewerId, action: entry.action, note: entry.note,
      call_details: entry.callDetails ? { called: entry.callDetails.called, at: entry.callDetails.at, read_back: entry.callDetails.readBack } : null,
    });
    return error ? error.message : null;
  },
  async createPatientCode(item) {
    const { data, error } = await db().rpc('create_patient_link_code', { p_report_id: item.key });
    return error ? { error: error.message } : { code: data as string };
  },
  async publishTeachingCase(item, title) {
    const { error } = await db().rpc('publish_teaching_case', { p_evaluation_id: item.evaluationId, p_title: title });
    if (error?.code === '23505') return 'This case is already in the Learning Hub.';
    return error ? error.message : null;
  },
  async explain(item, audience) {
    const { data, error } = await db().functions.invoke('ai-explain', { body: { evaluationId: item.evaluationId, audience } });
    if (error) {
      const body = await functionError(error);
      return { ok: false, problems: body.problems?.length ? body.problems : [body.error ?? 'Explanation failed'] };
    }
    return { ok: true, problems: [], explanation: (data as { explanation: CheckResult['explanation'] }).explanation };
  },
};

export const labApi: LabApi = APP_MODE === 'live' ? liveLabApi : demoLabApi;
