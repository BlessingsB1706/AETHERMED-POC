/**
 * POST /functions/v1/ai-explain   { "evaluationId": "<uuid>", "audience": "patient" | "clinician" }
 *
 * Layer 2: explains a stored Layer 1 evaluation in plain language. The AI never sets the decision:
 * the response's "decision" always comes from the database. Only de-identified data is sent.
 * Every call (including refusals and outputs that fail the guardrails) is stored in ai_explanations.
 *
 * Secrets: ANTHROPIC_API_KEY (required). Optional: AI_MODEL (default claude-opus-5-5).
 */
import Anthropic from 'npm:@anthropic-ai/sdk@1.18.0';
import { buildExplainInput, checkExplanation, EXPLANATION_SCHEMA, LIBRARY_VERSION, PROMPT_VERSION, SYSTEM_PROMPT } from '../_shared/aiExplain/contract.ts';
import type { Audience } from '../_shared/aiExplain/contract.ts';
import type { Decision, Evaluation, Flag, LabReport, LabResult } from '../_shared/labRules/index.ts';
import { corsHeaders, isUuid, json, requireUser } from '../_shared/http.ts';

interface Row {
  id: string;
  ruleset_version: string;
  decision: Decision;
  flags: Flag[];
  normalized: LabResult[];
  lab_reports: { age_years: number; patients: { sex: 'F' | 'M'; duffy_null: boolean | null; on_anticoagulant: boolean } };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const caller = await requireUser(req);
  if (caller instanceof Response) return caller;
  const { userId, userClient, serviceClient } = caller;

  let evaluationId: unknown, audience: unknown;
  try {
    ({ evaluationId, audience } = await req.json());
  } catch {
    return json({ error: 'Body must be JSON' }, 400);
  }
  if (!isUuid(evaluationId)) return json({ error: 'evaluationId must be a UUID' }, 400);
  if (audience !== 'patient' && audience !== 'clinician') return json({ error: 'audience must be "patient" or "clinician"' }, 400);

  // Read as the user: RLS guarantees they belong to the lab that owns this evaluation.
  const { data: row, error } = await userClient
    .from('evaluations')
    .select('id, ruleset_version, decision, flags, normalized, lab_reports(age_years, patients(sex, duffy_null, on_anticoagulant))')
    .eq('id', evaluationId)
    .maybeSingle<Row>();
  if (error) return json({ error: error.message }, 500);
  if (!row) return json({ error: 'Evaluation not found' }, 404);

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ error: 'AI is not configured on this server' }, 503);

  // Rebuild the minimum needed for the contract. Identifiers are placeholders and are dropped by buildExplainInput.
  const p = row.lab_reports.patients;
  const report: LabReport = {
    id: 'redacted',
    patient: { id: 'redacted', sex: p.sex, ageYears: Number(row.lab_reports.age_years), duffyNull: p.duffy_null ?? undefined, onAnticoagulant: p.on_anticoagulant },
    results: row.normalized, sample: {},
  };
  const evaluation: Evaluation = { reportId: 'redacted', rulesetVersion: row.ruleset_version, decision: row.decision, flags: row.flags, normalized: row.normalized };
  const input = buildExplainInput(report, evaluation, audience as Audience);
  const model = Deno.env.get('AI_MODEL') ?? 'claude-opus-5-5';

  const client = new Anthropic({ apiKey });
  let response;
  try {
    response = await client.beta.messages.create({
      model,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: EXPLANATION_SCHEMA } },
      // Stable system prompt + library first, cached; the per-report payload goes last.
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: `Explain this report for a ${input.audience}:\n${JSON.stringify(input)}` }],
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return json({ error: 'AI is busy, try again shortly' }, 429);
    if (err instanceof Anthropic.APIError) return json({ error: `AI service error (${err.status})` }, 502);
    throw err;
  }

  const store = (output: unknown, problems: string[]) =>
    serviceClient.from('ai_explanations').insert({
      evaluation_id: row.id, audience: input.audience, model: response.model, prompt_version: PROMPT_VERSION,
      library_version: LIBRARY_VERSION, input, output, check_problems: problems, stop_reason: response.stop_reason,
      usage: response.usage, requested_by: userId,
    });

  if (response.stop_reason === 'refusal') {
    await store(null, ['model declined to answer']);
    return json({ error: 'The AI declined to explain this report. Please review it manually.', decision: row.decision }, 422);
  }

  const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* handled by checkExplanation */
  }
  const check = checkExplanation(parsed, input);
  await store(check.ok ? check.explanation : parsed, check.problems);
  if (!check.ok) return json({ error: 'The AI output failed safety checks and was not shown.', problems: check.problems, decision: row.decision }, 422);

  // decision comes from the database, never from the model
  return json({ decision: row.decision, rulesetVersion: row.ruleset_version, explanation: check.explanation, model: response.model, promptVersion: PROMPT_VERSION });
});
