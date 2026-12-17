/**
 * Graders for the AI explanation eval. Deterministic (no LLM judge), so two runs grade identically.
 * A case passes only if EVERY check passes. Checks:
 *  1. guardrails   - the production checkExplanation() (schema, every flag once, no invented flags,
 *                    urgency matches the decision, no diagnosis claims, no medication advice)
 *  2. mentions     - each flag is explained with the concept that matters (hand-written rules below)
 *  3. sources      - every cited source exists in the library
 *  4. patient-safe - (patient audience) no internal rule ids, average sentence <= 22 words
 *  5. calm-normal  - (auto-verify) does not alarm: no "urgent"/"abnormal"/"concerning" wording
 */
import { checkExplanation, LIBRARY, type ExplainInput, type Explanation } from '../src/lib/aiExplain/contract.ts';
import type { Analyte } from '../src/lib/labRules/index.ts';

export interface Check { name: string; pass: boolean; detail?: string }
export interface Grade { pass: boolean; checks: Check[] }

const ANALYTE_WORDS: Record<Analyte, RegExp> = {
  K: /potassium/i, NA: /sodium/i, GLU: /glucose|sugar/i, CREA: /creatinine|kidney/i, HB: /ha?emoglobin/i,
  WBC: /white (blood )?cell/i, ANC: /neutrophil|\bANC\b/i, PLT: /platelet/i, INR: /\bINR\b|clotting/i, MCHC: /\bMCHC\b/i,
};

/** What an explanation of each flag must convey (hand-written). */
function requiredConcept(ruleId: string): { label: string; re: RegExp } | null {
  if (ruleId.startsWith('QC.') && ruleId.endsWith('.compromised')) return { label: 'new sample needed', re: /new sample|recollect|re-collect|repeat(ed)? (blood )?(sample|test)|another sample/i };
  if (ruleId === 'QC.GLU.delayed') return { label: 'processing delay', re: /delay|late|processing|falsely low|time/i };
  if (ruleId.startsWith('DELTA.')) return { label: 'change since previous result', re: /chang|rise|risen|rose|increase|drop|fell|fall|previous|earlier|since/i };
  if (ruleId.endsWith('.implausible')) return { label: 'likely error, re-check', re: /error|mistake|typo|check|rerun|re-run|not (physiologically )?possible|impossible/i };
  if (ruleId.endsWith('.unit.unknown')) return { label: 'unit problem', re: /unit/i };
  if (ruleId.includes('duffy')) return { label: 'Duffy-null context', re: /duffy/i };
  if (ruleId === 'SCOPE.pediatric') return { label: 'child / pediatric ranges', re: /child|pa?ediatric|children|age/i };
  return null;
}

const sentences = (t: string) => t.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

export function grade(raw: unknown, input: ExplainInput, ruleIds: string[]): Grade {
  const checks: Check[] = [];
  const guard = checkExplanation(raw, input);
  checks.push({ name: 'guardrails', pass: guard.ok, detail: guard.problems.join('; ') || undefined });
  if (!guard.ok || !guard.explanation) return { pass: false, checks };
  const e: Explanation = guard.explanation;

  // 2. mentions
  const missing: string[] = [];
  for (const id of ruleIds) {
    const item = e.items.find((i) => i.ruleId === id)?.explanation ?? '';
    const text = `${item} ${e.summary} ${e.headline}`;
    const analyte = id.split('.')[id.startsWith('QC.') || id.startsWith('DELTA.') ? 1 : 0] as Analyte;
    if (ANALYTE_WORDS[analyte] && !ANALYTE_WORDS[analyte].test(item)) missing.push(`${id}: name the test`);
    const concept = requiredConcept(id);
    if (concept && !concept.re.test(text)) missing.push(`${id}: ${concept.label}`);
  }
  checks.push({ name: 'mentions', pass: missing.length === 0, detail: missing.join('; ') || undefined });

  // 3. sources exist
  const unknown = e.sources.filter((s) => !LIBRARY.includes(`[${s}]`));
  checks.push({ name: 'sources', pass: unknown.length === 0, detail: unknown.length ? `unknown: ${unknown.join(', ')}` : undefined });

  const all = [e.headline, e.summary, ...e.items.map((i) => i.explanation), ...e.nextSteps].join(' ');
  // 4. patient-safe language
  if (input.audience === 'patient') {
    const leaked = /\b(QC|DELTA|SCOPE|[A-Z]{1,5})\.(range|critical|implausible|compromised|delayed|unit|pediatric)\b/.test(all);
    const s = sentences(all);
    const avg = s.length ? s.reduce((n, x) => n + words(x), 0) / s.length : 0;
    checks.push({ name: 'patient-safe', pass: !leaked && avg <= 22, detail: [leaked && 'internal rule id shown', avg > 22 && `avg sentence ${avg.toFixed(1)} words`].filter(Boolean).join('; ') || undefined });
  }
  // 5. calm when nothing is wrong
  if (input.decision === 'auto-verify') {
    const alarming = /\burgent|abnormal|concerning|worrying|dangerous|critical\b/i.test(all);
    checks.push({ name: 'calm-normal', pass: !alarming, detail: alarming ? 'alarming wording on a normal report' : undefined });
  }
  return { pass: checks.every((c) => c.pass), checks };
}
