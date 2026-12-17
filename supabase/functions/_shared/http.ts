import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

/** Set ALLOWED_ORIGIN (e.g. https://aethermed-xi.vercel.app) as a function secret in production. */
export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

export interface Caller {
  userId: string;
  /** Acts as the signed-in user: row-level security applies. Use for all reads and user-owned writes. */
  userClient: SupabaseClient;
  /** Bypasses RLS. Use ONLY for server-owned writes (evaluations, ai_explanations), after a user-scoped check. */
  serviceClient: SupabaseClient;
}

export async function requireUser(req: Request): Promise<Caller | Response> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return json({ error: 'Not signed in' }, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return json({ error: 'Server is not configured' }, 500);

  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data, error } = await userClient.auth.getUser();
  if (error || !data.user) return json({ error: 'Invalid or expired session' }, 401);
  const serviceClient = createClient(url, serviceKey, { auth: { persistSession: false } });
  return { userId: data.user.id, userClient, serviceClient };
}

export const isUuid = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
