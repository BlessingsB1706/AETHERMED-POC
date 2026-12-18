/**
 * POST /functions/v1/health   (admins only)
 * Live checks (database latency, auth, rules engine version, AI key present), workload numbers from
 * admin_health_stats(), and the latest front-end errors. Feeds the admin Server health page.
 */
import { RULESET_VERSION } from '../_shared/labRules/index.ts';
import { PROMPT_VERSION } from '../_shared/aiExplain/contract.ts';
import { corsHeaders, json, requireUser } from '../_shared/http.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST' && req.method !== 'GET') return json({ error: 'Use POST' }, 405);

  const caller = await requireUser(req);           // also proves Auth is working
  if (caller instanceof Response) return caller;
  const { userClient } = caller;

  const t0 = performance.now();
  const stats = await userClient.rpc('admin_health_stats');
  const dbLatencyMs = Math.round(performance.now() - t0);
  if (stats.error?.code === '42501') return json({ error: 'Admins only' }, 403);

  const errors = await userClient.from('client_errors').select('message, url, release, at').order('at', { ascending: false }).limit(10);
  const aiConfigured = Boolean(Deno.env.get('ANTHROPIC_API_KEY'));

  return json({
    checkedAt: new Date().toISOString(),
    services: [
      { name: 'Database', ok: !stats.error, detail: stats.error ? stats.error.message : `${dbLatencyMs} ms query` },
      { name: 'Auth', ok: true, detail: 'session verified' },
      { name: 'Rules engine', ok: true, detail: `ruleset ${RULESET_VERSION}` },
      { name: 'AI explanations', ok: aiConfigured, detail: aiConfigured ? `prompt ${PROMPT_VERSION}` : 'ANTHROPIC_API_KEY not set' },
    ],
    stats: stats.data ?? null,
    recentErrors: errors.data ?? [],
  });
});
