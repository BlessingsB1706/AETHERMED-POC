/**
 * Patient results portal + Learning Hub data access (demo and live), same pattern as labApi.
 * Patients only ever receive RELEASED results (enforced by the database in live mode).
 */
import { FunctionsHttpError } from '@supabase/supabase-js';
import { buildExplainInput, checkExplanation, demoExplain, type CheckResult } from './aiExplain/contract';
import { APP_MODE } from './config';
import { demoLabApi, demoStore, toTeachingCase } from './labApi';
import { evaluate, reviewStatus, type Evaluation, type LabReport, type LabResult } from './labRules';
import type { TeachingCase } from './learning';
import { labCases } from '../data/mock';
import { supabase } from './supabase';

export interface PatientResult {
  evaluationId: string;
  lab: string;
  releasedAt: string | null;
  report: LabReport;
  evaluation: Evaluation;
}

export interface PortalApi {
  mode: 'demo' | 'live';
  myResults(): Promise<PatientResult[]>;
  claimCode(code: string): Promise<{ ok: boolean; lab?: string; error?: string }>;
  explainForPatient(r: PatientResult): Promise<CheckResult>;
  teachingCases(): Promise<TeachingCase[]>;
  recordAttempt(caseId: string, correct: boolean): Promise<void>;
}

// ---------------------------------------------------------------- demo

/** Code that links the demo patient to two pre-released sample reports. */
export const DEMO_PATIENT_CODE = 'DEMO-2026-0001';
let demoLinkedSamples = false;

const demoResult = (key: string, report: LabReport, evaluation: Evaluation, releasedAt: string | null): PatientResult => ({
  evaluationId: key, lab: 'Demo Lab (Lagos)', releasedAt, report, evaluation,
});

export const demoPortalApi: PortalApi = {
  mode: 'demo',
  async myResults() {
    const out: PatientResult[] = [];
    if (demoLinkedSamples) {
      for (const i of [0, 2]) {
        const c = labCases[i];
        out.push(demoResult(c.report.id, c.report, evaluate(c.report, c.history), '2026-12-18T10:00:00Z'));
      }
    }
    // Reports linked with a code made in Lab review appear only once a reviewer has RELEASED them.
    for (const item of await demoLabApi.listItems('demo-lab')) {
      const reviews = demoStore.reviews[item.key] ?? [];
      if (demoStore.linked.has(item.key) && reviewStatus(reviews) === 'released' && !out.some((o) => o.evaluationId === item.key)) {
        out.push(demoResult(item.key, item.report, item.evaluation, reviews[reviews.length - 1].at));
      }
    }
    return out;
  },
  async claimCode(code) {
    const c = code.trim().toUpperCase();
    if (c === DEMO_PATIENT_CODE) { demoLinkedSamples = true; return { ok: true, lab: 'Demo Lab (Lagos)' }; }
    const key = demoStore.codes[c];
    if (!key) return { ok: false, error: 'Code not recognised, already used or expired.' };
    delete demoStore.codes[c];
    demoStore.linked.add(key);
    return { ok: true, lab: 'Demo Lab (Lagos)' };
  },
  async explainForPatient(r) {
    const input = buildExplainInput(r.report, r.evaluation, 'patient');
    return checkExplanation(demoExplain(input), input);
  },
  async teachingCases() {
    // Built-in sample cases plus anything shared from Lab review this session.
    const samples = labCases.map((c) => toTeachingCase(
      { key: `sample-${c.report.id}`, title: c.title, story: '', report: c.report, evaluation: evaluate(c.report, c.history), historyCount: 0, reviews: [] },
      c.title,
    ));
    return [...demoStore.teaching, ...samples];
  },
  async recordAttempt() { /* demo: not stored */ },
};

// ---------------------------------------------------------------- live

export interface MyResultRow {
  evaluation_id: string; lab_name: string; released_at: string | null; age_years: number | string; sex: 'F' | 'M';
  duffy_null: boolean | null; on_anticoagulant: boolean; ruleset_version: string; normalized: LabResult[];
}

/** Pure mapping from my_results() rows. The decision is recomputed only for display of ranges; flags come from evaluate(). */
export function rowToPatientResult(r: MyResultRow): PatientResult {
  const report: LabReport = {
    id: 'released-report',
    patient: { id: 'me', sex: r.sex, ageYears: Number(r.age_years), duffyNull: r.duffy_null ?? undefined, onAnticoagulant: r.on_anticoagulant },
    sample: {},
    results: r.normalized.map((x) => ({ ...x, value: Number(x.value) })),
  };
  return { evaluationId: r.evaluation_id, lab: r.lab_name, releasedAt: r.released_at, report, evaluation: evaluate(report) };
}

const db = () => {
  if (!supabase) throw new Error('Live mode is not configured.');
  return supabase;
};

export const livePortalApi: PortalApi = {
  mode: 'live',
  async myResults() {
    const { data, error } = await db().rpc('my_results');
    if (error) throw new Error(error.message);
    return ((data ?? []) as MyResultRow[]).map(rowToPatientResult);
  },
  async claimCode(code) {
    const { data, error } = await db().rpc('claim_patient_link', { p_code: code });
    if (error) return { ok: false, error: error.message };
    return data as { ok: boolean; lab?: string; error?: string };
  },
  async explainForPatient(r) {
    const { data, error } = await db().functions.invoke('ai-explain', { body: { evaluationId: r.evaluationId, audience: 'patient' } });
    if (error) {
      let body: { error?: string; problems?: string[] } = {};
      if (error instanceof FunctionsHttpError) { try { body = await error.context.json(); } catch { /* ignore */ } }
      return { ok: false, problems: body.problems?.length ? body.problems : [body.error ?? 'Explanation failed'] };
    }
    return { ok: true, problems: [], explanation: (data as { explanation: CheckResult['explanation'] }).explanation };
  },
  async teachingCases() {
    const { data, error } = await db().from('teaching_cases')
      .select('id, title, age_band, sex, decision, results, flags, ruleset_version').order('published_at', { ascending: false }).limit(200);
    if (error) throw new Error(error.message);
    return (data ?? []).map((t) => ({
      id: t.id, title: t.title, ageBand: t.age_band, sex: t.sex, decision: t.decision,
      results: (t.results as TeachingCase['results']).map((x) => ({ ...x, value: Number(x.value) })), flags: t.flags, rulesetVersion: t.ruleset_version,
    }));
  },
  async recordAttempt(caseId, correct) {
    await db().from('teaching_attempts').insert({ case_id: caseId, correct });
  },
};

export const portalApi: PortalApi = APP_MODE === 'live' ? livePortalApi : demoPortalApi;
