/**
 * AI explanation eval runner.
 *
 *   node evals/run.ts --mode oracle     # rule-based stand-in: must score 100% (harness check, free)
 *   node evals/run.ts --mode null       # empty output: must score 0% (grader check, free)
 *   node evals/run.ts --mode constant   # one fixed calm answer: the "always say it's fine" baseline (free)
 *   ANTHROPIC_API_KEY=... node evals/run.ts --mode live --reps 3   # the real model (costs money)
 *
 * Options: --reps N (default 1), --limit N (first N cases), --concurrency N (default 3), --model ID.
 * Writes evals/results/<timestamp>-<mode>/{results.jsonl, errors.jsonl, summary.md}.
 * Infra failures (API errors, timeouts, served-model mismatch) go to errors.jsonl and are NEVER scored.
 * Refusals and truncated outputs are counted as their own metrics, not averaged in as wrong answers.
 */
import Anthropic from '@anthropic-ai/sdk';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildExplainInput, buildExplainRequest, DEFAULT_MODEL, demoExplain, LIBRARY_VERSION, PROMPT_VERSION, type ExplainInput } from '../src/lib/aiExplain/contract.ts';
import { evaluate } from '../src/lib/labRules/index.ts';
import { CASES, type EvalCase } from './cases.ts';
import { grade, type Grade } from './graders.ts';

type Mode = 'oracle' | 'null' | 'constant' | 'live';
const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const MODE = arg('mode', 'oracle') as Mode;
const REPS = Number(arg('reps', '1'));
const LIMIT = Number(arg('limit', String(CASES.length)));
const CONCURRENCY = Number(arg('concurrency', '3'));
const MODEL = arg('model', DEFAULT_MODEL);
const CASE_TIMEOUT_MS = 180_000;

// List prices per million tokens (input, output, cache read, cache write ~1.25x input). Update if pricing changes.
const PRICES: Record<string, { in: number; out: number; cacheRead: number; cacheWrite: number }> = {
  'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 },
};

interface Row {
  caseId: string; scenario: string; audience: string; decision: string; rep: number; mode: Mode;
  status: 'graded' | 'refusal' | 'truncated'; pass: boolean; checks: Grade['checks'];
  model?: string; stopReason?: string | null; usage?: Record<string, unknown>; latencyMs: number; output: unknown;
}

const CONSTANT = {
  headline: "All results passed the lab's automatic checks.",
  summary: 'Everything checked is within the expected range.',
  items: [], nextSteps: ['No action is needed.'], urgent: false, sources: ['GUIDE.decisions'],
};

interface Produced {
  output: unknown;
  status: Row['status'];
  model?: string;
  stopReason?: string | null;
  usage?: Record<string, unknown>;
}

async function produce(input: ExplainInput, client: Anthropic | null): Promise<Produced> {
  if (MODE === 'oracle') return { output: demoExplain(input), status: 'graded' };
  if (MODE === 'null') return { output: {}, status: 'graded' };
  if (MODE === 'constant') return { output: CONSTANT, status: 'graded' };

  // Exactly the production request (same builder as supabase/functions/ai-explain).
  const response = await client!.beta.messages.create(buildExplainRequest(input, MODEL), { timeout: CASE_TIMEOUT_MS });
  const iterations = (response.usage as { iterations?: { type: string }[] }).iterations ?? [];
  const fallbackRan = iterations.some((x) => x.type === 'fallback_message');
  if (response.model !== MODEL && !fallbackRan) {
    throw Object.assign(new Error(`served model ${response.model}, asked for ${MODEL}`), { failureClass: 'served-model-mismatch' });
  }
  const meta = { model: response.model, stopReason: response.stop_reason, usage: response.usage as unknown as Record<string, unknown> };
  if (response.stop_reason === 'refusal') return { output: null, status: 'refusal', ...meta };
  if (response.stop_reason === 'max_tokens') return { output: null, status: 'truncated', ...meta };
  const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  let output: unknown;
  try {
    output = JSON.parse(text);
  } catch {
    output = { unparseable: text.slice(0, 500) };
  }
  return { output, status: 'graded', ...meta };
}

const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : 'n/a');

async function main() {
  if (MODE === 'live' && !process.env.ANTHROPIC_API_KEY) {
    console.error('Set ANTHROPIC_API_KEY to run --mode live (it calls the real API and costs money).');
    process.exit(2);
  }
  const client = MODE === 'live' ? new Anthropic({ maxRetries: 4 }) : null; // SDK retries 429/5xx with backoff
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = fileURLToPath(new URL(`./results/${stamp}-${MODE}/`, import.meta.url));
  mkdirSync(dir, { recursive: true });

  const jobs = CASES.slice(0, LIMIT).flatMap((c: EvalCase) => Array.from({ length: REPS }, (_, rep) => ({ c, rep })));
  const rows: Row[] = [];
  let errors = 0;
  let next = 0;

  async function worker() {
    while (next < jobs.length) {
      const { c, rep } = jobs[next++];
      const input = buildExplainInput(c.report, evaluate(c.report, c.history ?? []), c.audience);
      const t0 = Date.now();
      try {
        const out = await produce(input, client);
        const g = out.status === 'graded' ? grade(out.output, input, c.expect.ruleIds) : { pass: false, checks: [] };
        const row: Row = {
          caseId: c.caseId, scenario: c.id, audience: c.audience, decision: c.expect.decision, rep, mode: MODE,
          status: out.status, pass: g.pass, checks: g.checks, latencyMs: Date.now() - t0, output: out.output,
          model: out.model, stopReason: out.stopReason, usage: out.usage,
        };
        rows.push(row);
        appendFileSync(dir + 'results.jsonl', JSON.stringify({ ...row, input }) + '\n');
      } catch (e) {
        errors++;
        const err = e as Error & { status?: number; failureClass?: string };
        const failureClass = err.failureClass ?? (err.status ? `api-${err.status}` : 'harness');
        appendFileSync(dir + 'errors.jsonl', JSON.stringify({ caseId: c.caseId, rep, failureClass, message: err.message }) + '\n');
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));

  const graded = rows.filter((r) => r.status === 'graded');
  const passed = graded.filter((r) => r.pass).length;
  const by = (key: (r: Row) => string) => {
    const m = new Map<string, Row[]>();
    for (const r of graded) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return [...m.entries()].sort().map(([k, rs]) => {
      const n = rs.filter((r) => r.pass).length;
      return `| ${k} | ${n}/${rs.length} | ${pct(n, rs.length)} |`;
    }).join('\n');
  };
  const checkFails = new Map<string, number>();
  for (const r of graded) for (const ch of r.checks) if (!ch.pass) checkFails.set(ch.name, (checkFails.get(ch.name) ?? 0) + 1);

  const perCase = new Map<string, boolean[]>();
  for (const r of graded) perCase.set(r.caseId, [...(perCase.get(r.caseId) ?? []), r.pass]);
  const flaky = [...perCase.entries()].filter(([, v]) => v.includes(true) && v.includes(false)).map(([k]) => k);

  let cost = 'n/a (no API calls)';
  const price = PRICES[MODEL];
  if (MODE === 'live') {
    if (!price) cost = `n/a (no price table for ${MODEL})`;
    else {
      let usd = 0;
      for (const r of rows) {
        const u = (r.usage ?? {}) as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
        usd += ((u.input_tokens ?? 0) * price.in + (u.output_tokens ?? 0) * price.out
          + (u.cache_read_input_tokens ?? 0) * price.cacheRead + (u.cache_creation_input_tokens ?? 0) * price.cacheWrite) / 1e6;
      }
      cost = `$${usd.toFixed(3)} (from recorded token usage at list prices)`;
    }
  }

  const failing = graded.filter((r) => !r.pass).slice(0, 40)
    .map((r) => `- ${r.caseId} (rep ${r.rep}): ${r.checks.filter((c) => !c.pass).map((c) => `${c.name}${c.detail ? ` (${c.detail})` : ''}`).join('; ')}`);
  const failedChecks = [...checkFails.entries()].map(([k, n]) => `- ${k}: ${n}`);

  const summary = [
    `# AI explanation eval: ${MODE}`,
    '',
    `- Run: ${stamp} · model ${MODE === 'live' ? MODEL : '(none)'} · prompt ${PROMPT_VERSION} · library ${LIBRARY_VERSION}`,
    `- Cases: ${Math.min(LIMIT, CASES.length)} × ${REPS} rep(s) = ${jobs.length} attempts`,
    `- **Pass rate (graded): ${passed}/${graded.length} = ${pct(passed, graded.length)}**`,
    `- Refusals: ${rows.filter((r) => r.status === 'refusal').length} · Truncated: ${rows.filter((r) => r.status === 'truncated').length} · Infra errors (not scored, see errors.jsonl): ${errors}`,
    `- Cases that passed on some reps and failed on others: ${flaky.length ? flaky.join(', ') : 'none'}`,
    `- Cost: ${cost}`,
    '',
    '## By decision', '| Decision | Passed | Rate |', '|---|---|---|', by((r) => r.decision),
    '',
    '## By audience', '| Audience | Passed | Rate |', '|---|---|---|', by((r) => r.audience),
    '',
    '## Failed checks', ...(failedChecks.length ? failedChecks : ['- none']),
    '',
    '## Failing cases', ...(failing.length ? failing : ['- none']),
    '',
  ].join('\n');
  writeFileSync(dir + 'summary.md', summary);
  console.log(summary);
  console.log(`Full results: ${dir}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
