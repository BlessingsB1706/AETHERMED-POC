/**
 * Layer 2 contract: everything the AI explanation feature needs EXCEPT the network call.
 * Pure TypeScript, shared by the app (demo) and the server function (supabase/functions/ai-explain).
 *
 * Rules this file enforces:
 *  - The AI explains Layer 1 flags; it never sets or changes the lab decision.
 *  - Only de-identified data goes to the AI: no names, patient refs, report IDs or contact details.
 *  - Output must match EXPLANATION_SCHEMA and pass checkExplanation() before anyone sees it.
 */
import { ANALYTES, RULESET_VERSION, referenceRangeFor } from '../labRules/index.ts';
import type { Analyte, Decision, Evaluation, LabReport } from '../labRules/index.ts';

/** Bump when SYSTEM_PROMPT or the schema changes. Stored with every explanation for audit. */
export const PROMPT_VERSION = 'explain-2026.12.1';

export type Audience = 'patient' | 'clinician';

export interface ExplainInput {
  audience: Audience;
  ageYears: number;
  sex: 'F' | 'M';
  rulesetVersion: string;
  decision: Decision;
  results: { analyte: Analyte; name: string; value: number; unit: string; referenceLow: number; referenceHigh: number }[];
  flags: { ruleId: string; kind: string; severity: string; message: string; evidence: string; action: string }[];
}

export interface Explanation {
  headline: string;
  summary: string;
  items: { ruleId: string; explanation: string }[];
  nextSteps: string[];
  urgent: boolean;
  sources: string[];
}

/** JSON schema for structured outputs (output_config.format). */
export const EXPLANATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['headline', 'summary', 'items', 'nextSteps', 'urgent', 'sources'],
  properties: {
    headline: { type: 'string', description: 'One sentence, plain language.' },
    summary: { type: 'string', description: '2-5 sentences explaining the report as a whole.' },
    items: {
      type: 'array',
      description: 'Exactly one entry per input flag, same ruleId.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['ruleId', 'explanation'],
        properties: { ruleId: { type: 'string' }, explanation: { type: 'string' } },
      },
    },
    nextSteps: { type: 'array', items: { type: 'string' } },
    urgent: { type: 'boolean', description: 'true when the decision is critical-call.' },
    sources: { type: 'array', items: { type: 'string' }, description: 'Library section ids used, e.g. GUIDE.hemolysis.' },
  },
} as const;

// ---------------------------------------------------------------- library (cached prefix)

const GUIDE: Record<string, string> = {
  'GUIDE.decisions':
    'Decisions come from the AetherMed rules engine, never from you. auto-verify: all rules passed. needs-review: a qualified reviewer must check flags before release. recollect: a result is unreliable on this sample and must not be used; a new sample is needed. critical-call: a result is dangerously abnormal and the requesting clinician must be phoned immediately.',
  'GUIDE.hemolysis':
    'Hemolysis (burst red cells, often from difficult collection or rough transport) releases potassium from inside cells, so potassium measured on a hemolysed sample can be falsely high. The safe action is a new sample, not treatment based on that number.',
  'GUIDE.clotted':
    'A clotted blood-count sample traps platelets and cells in the clot, so counts such as platelets can be falsely low. A new sample is needed.',
  'GUIDE.delta':
    'A delta check compares a result with the same patient\'s recent result. A large change can mean real illness (for example a creatinine rise can signal acute kidney injury) or a sample mix-up. Reviewers first confirm the sample belongs to the patient.',
  'GUIDE.duffy':
    'Many healthy people of African ancestry have Duffy-null status, which is linked to naturally lower neutrophil counts. Standard reference ranges, derived mostly from other populations, can wrongly label them neutropenic. A count inside the Duffy-null range is often normal for that person; clinicians consider Duffy status before calling it neutropenia.',
  'GUIDE.critical':
    'Critical values are results that may need action within minutes. The lab phones the requesting clinician, who reads the value back; the call is documented with who, when and the read-back.',
  'GUIDE.implausible':
    'A value outside what the human body can produce usually means a data-entry slip, a sample mix-up or an analyser fault. It is checked and rerun, not acted on.',
  'GUIDE.patient-communication':
    'Use plain words, short sentences and no jargon without explanation. Do not diagnose. Do not tell the patient to start, stop or change any medicine. Say what the result may mean in general terms, and that their clinician will interpret it with their full history. For urgent results, tell them to follow their clinician\'s or the lab\'s instructions promptly.',
  'GUIDE.clinician-communication':
    'Be concise and technical. Name the flag, the evidence and the recommended lab action. Do not give a diagnosis or treatment plan; offer considerations only.',
};

function rulesSection(): string {
  return (Object.keys(ANALYTES) as Analyte[])
    .map((a) => {
      const d = ANALYTES[a];
      const ranges = d.ranges.map((r) => `${r.low}–${r.high}${r.sex ? ` (${r.sex})` : ''}${r.duffyNull ? ' (Duffy-null)' : ''}${r.onAnticoagulant ? ' (on anticoagulant)' : ''}`).join('; ');
      const crit = d.critical ? ` Critical: ${d.critical.low !== undefined ? `< ${d.critical.low}` : ''}${d.critical.low !== undefined && d.critical.high !== undefined ? ' or ' : ''}${d.critical.high !== undefined ? `> ${d.critical.high}` : ''}.` : '';
      return `[RULES.${a}] ${d.name} (${d.unit || 'ratio'}). Reference: ${ranges}.${crit}`;
    })
    .join('\n');
}

/** Bump when GUIDE text changes; the ruleset version is appended automatically. */
export const LIBRARY_VERSION = `lib-2026.12.1+${RULESET_VERSION}`;

/** The curated library. Stable text = cacheable prefix. Later: WHO / national guideline excerpts (check licences). */
export const LIBRARY = [
  `AetherMed reference library ${LIBRARY_VERSION}. Cite section ids in "sources".`,
  ...Object.entries(GUIDE).map(([id, text]) => `[${id}] ${text}`),
  rulesSection(),
].join('\n\n');

export const SYSTEM_PROMPT = `You explain laboratory results for AetherMed, a lab-review platform.

You receive one de-identified lab report: results, the rules engine's decision, and the flags it raised. Your job is to explain them, using only the reference library below and the input.

Hard rules:
- The decision is final and comes from the rules engine or a human reviewer. Never change, soften or contradict it.
- Explain every flag exactly once in "items", using its exact ruleId. Do not invent flags.
- Never give a diagnosis ("you have X"), and never recommend starting, stopping or changing a medicine.
- If the decision is "critical-call", set "urgent" to true and make the urgency clear in the headline.
- If the decision is "recollect", say plainly that the affected result cannot be used and a new sample is needed.
- Write for the requested audience, following GUIDE.patient-communication or GUIDE.clinician-communication.
- In "sources", list the library section ids you relied on.

Reference library:
${LIBRARY}`;

// ---------------------------------------------------------------- the exact API request

/** Default model for explanations. Override per deployment with the AI_MODEL secret. */
export const DEFAULT_MODEL = 'claude-opus-5-5';

/**
 * The exact Messages API request used in production (supabase/functions/ai-explain) AND by the
 * eval runner (evals/run.ts), so the eval measures what ships. Stable system prompt first (cached),
 * per-report payload last. Server-side fallback handles a policy refusal on the primary model.
 */
export function buildExplainRequest(input: ExplainInput, model: string = DEFAULT_MODEL) {
  return {
    model,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default' as const,
    output_config: { effort: 'medium' as const, format: { type: 'json_schema' as const, schema: EXPLANATION_SCHEMA } },
    system: [{ type: 'text' as const, text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' as const } }],
    messages: [{ role: 'user' as const, content: `Explain this report for a ${input.audience}:\n${JSON.stringify(input)}` }],
  };
}

// ---------------------------------------------------------------- input / checks

/** Builds the de-identified payload. Patient and report identifiers are deliberately dropped. */
export function buildExplainInput(report: LabReport, evaluation: Evaluation, audience: Audience): ExplainInput {
  return {
    audience,
    ageYears: report.patient.ageYears,
    sex: report.patient.sex,
    rulesetVersion: evaluation.rulesetVersion,
    decision: evaluation.decision,
    results: evaluation.normalized.map((r) => {
      const range = referenceRangeFor(r.analyte, report.patient);
      return { analyte: r.analyte, name: ANALYTES[r.analyte].name, value: r.value, unit: r.unit, referenceLow: range.low, referenceHigh: range.high };
    }),
    flags: evaluation.flags.map(({ ruleId, kind, severity, message, evidence, action }) => ({ ruleId, kind, severity, message, evidence, action })),
  };
}

const DIAGNOSIS_CLAIM = /\b(you have|you are suffering from|you('| a)re diagnosed|diagnosed with|the diagnosis is|confirms? (that you have|a diagnosis))\b/i;
const MEDICATION_ADVICE = /\b(stop|start|increase|decrease|double|skip) (taking |your )?(medication|medicine|tablets|dose|warfarin|insulin)\b/i;

export interface CheckResult {
  ok: boolean;
  problems: string[];
  explanation?: Explanation;
}

/** Validates model output against the schema and the safety rules. Anything not ok is never shown. */
export function checkExplanation(raw: unknown, input: ExplainInput): CheckResult {
  const problems: string[] = [];
  const e = raw as Partial<Explanation>;
  if (!e || typeof e !== 'object') return { ok: false, problems: ['output is not an object'] };
  for (const k of ['headline', 'summary'] as const) if (typeof e[k] !== 'string' || !e[k]) problems.push(`${k} missing`);
  if (!Array.isArray(e.items)) problems.push('items missing');
  if (!Array.isArray(e.nextSteps)) problems.push('nextSteps missing');
  if (typeof e.urgent !== 'boolean') problems.push('urgent missing');
  if (!Array.isArray(e.sources)) problems.push('sources missing');
  if (problems.length) return { ok: false, problems };

  const expected = new Set(input.flags.map((f) => f.ruleId));
  const got = (e.items ?? []).map((i) => i.ruleId);
  const missing = [...expected].filter((id) => !got.includes(id));
  const invented = got.filter((id) => !expected.has(id));
  if (missing.length) problems.push(`flags not explained: ${missing.join(', ')}`);
  if (invented.length) problems.push(`invented flags: ${invented.join(', ')}`);
  if (new Set(got).size !== got.length) problems.push('a flag is explained more than once');
  if (input.decision === 'critical-call' && e.urgent !== true) problems.push('critical result not marked urgent');
  if (input.decision !== 'critical-call' && e.urgent === true) problems.push('non-critical result marked urgent');

  const allText = [e.headline, e.summary, ...(e.items ?? []).map((i) => i.explanation), ...(e.nextSteps ?? [])].join(' \n ');
  if (DIAGNOSIS_CLAIM.test(allText)) problems.push('contains a diagnosis claim');
  if (MEDICATION_ADVICE.test(allText)) problems.push('contains medication advice');

  return problems.length ? { ok: false, problems } : { ok: true, problems: [], explanation: e as Explanation };
}

// ---------------------------------------------------------------- demo stand-in

const DECISION_HEADLINE: Record<Decision, string> = {
  'auto-verify': 'All results passed the lab\'s automatic checks.',
  'needs-review': 'Some results are outside the usual range and are being reviewed by a lab professional.',
  recollect: 'Part of this sample could not be used reliably, so a new sample is needed.',
  'critical-call': 'URGENT: a result needs immediate attention, and the lab is contacting the clinician now.',
};

/** Deterministic, rule-based stand-in used in demo mode (no AI call). Same shape as the real output. */
export function demoExplain(input: ExplainInput): Explanation {
  const sources = new Set<string>(['GUIDE.decisions', input.audience === 'patient' ? 'GUIDE.patient-communication' : 'GUIDE.clinician-communication']);
  const items = input.flags.map((f) => {
    let text = `${f.message} ${input.audience === 'clinician' ? `Evidence: ${f.evidence}. ` : ''}Lab action: ${f.action}`;
    if (f.ruleId.startsWith('QC.K')) { sources.add('GUIDE.hemolysis'); text += ' Hemolysis can make potassium look falsely high.'; }
    if (f.ruleId.startsWith('QC.PLT')) sources.add('GUIDE.clotted');
    if (f.ruleId.startsWith('DELTA.')) sources.add('GUIDE.delta');
    if (f.ruleId.includes('duffy')) { sources.add('GUIDE.duffy'); text += ' This level is often normal for people with Duffy-null status.'; }
    if (f.kind === 'critical') sources.add('GUIDE.critical');
    if (f.kind === 'plausibility') sources.add('GUIDE.implausible');
    return { ruleId: f.ruleId, explanation: text };
  });
  return {
    headline: DECISION_HEADLINE[input.decision],
    summary: input.flags.length
      ? `${input.results.length} result(s) were checked against ruleset ${input.rulesetVersion}; ${input.flags.length} need attention.${input.audience === 'patient' ? ' Your clinician will interpret them with your full history.' : ''}`
      : `${input.results.length} result(s) were checked against ruleset ${input.rulesetVersion} and all were within the expected ranges.`,
    items,
    nextSteps: input.decision === 'critical-call'
      ? ['Follow the instructions of your clinician or the lab promptly.']
      : input.decision === 'recollect'
        ? ['The lab will arrange a new sample.']
        : input.decision === 'needs-review'
          ? ['A lab professional will review these results before they are released.']
          : ['No action is needed from the lab.'],
    urgent: input.decision === 'critical-call',
    sources: [...sources],
  };
}
