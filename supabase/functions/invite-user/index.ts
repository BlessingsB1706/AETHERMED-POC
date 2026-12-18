/**
 * POST /functions/v1/invite-user   (admins only)
 *   { "email": "...", "fullName": "...", "role": "professional" | "admin", "labId"?: "<uuid>", "memberRole"?: "scientist" | "pathologist" | "manager" }
 *
 * Sends a Supabase Auth invitation email. The link opens /reset-password, where the person sets a password.
 * Because an admin vouches for them, the account is created already verified with the given role
 * (and lab membership). Recorded in the audit log.
 * Secrets: SITE_URL (e.g. https://app.example.com), used to build the invite link.
 */
import { corsHeaders, isUuid, json, requireUser } from '../_shared/http.ts';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const caller = await requireUser(req);
  if (caller instanceof Response) return caller;
  const { userId, serviceClient } = caller;

  const { data: me } = await serviceClient.from('profiles').select('role').eq('id', userId).single();
  if (me?.role !== 'admin') return json({ error: 'Admins only' }, 403);

  let body: { email?: string; fullName?: string; role?: string; labId?: string; memberRole?: string };
  try { body = await req.json(); } catch { return json({ error: 'Body must be JSON' }, 400); }
  const email = (body.email ?? '').trim().toLowerCase();
  const fullName = (body.fullName ?? '').trim();
  const role = body.role;
  const memberRole = body.memberRole ?? 'scientist';
  if (!EMAIL.test(email)) return json({ error: 'Enter a valid email address' }, 400);
  if (fullName.length < 2 || fullName.length > 120) return json({ error: 'Enter the person\'s full name' }, 400);
  if (role !== 'professional' && role !== 'admin') return json({ error: 'role must be "professional" or "admin"' }, 400);
  if (body.labId !== undefined && body.labId !== '' && !isUuid(body.labId)) return json({ error: 'labId must be a UUID' }, 400);
  if (!['scientist', 'pathologist', 'manager'].includes(memberRole)) return json({ error: 'Invalid lab role' }, 400);

  const site = Deno.env.get('SITE_URL') ?? Deno.env.get('ALLOWED_ORIGIN');
  if (!site || site === '*') return json({ error: 'Set the SITE_URL secret to your production URL first' }, 500);

  const { data, error } = await serviceClient.auth.admin.inviteUserByEmail(email, {
    data: { full_name: fullName },
    redirectTo: `${site.replace(/\/$/, '')}/reset-password`,
  });
  if (error || !data.user) return json({ error: error?.message ?? 'Invitation failed' }, 422);
  const newId = data.user.id;

  // Profile row is created by the on_auth_user_created trigger; the server (no auth.uid()) may set privileges.
  const prof = await serviceClient.from('profiles').update(
    role === 'admin'
      ? { role: 'admin', admin_level: 'support', verification: 'not_required', full_name: fullName }
      : { role: 'professional', verification: 'verified', full_name: fullName },
  ).eq('id', newId);
  if (prof.error) return json({ error: `Invited, but setting the role failed: ${prof.error.message}` }, 500);

  if (body.labId) {
    const mem = await serviceClient.from('lab_members').insert({ lab_id: body.labId, user_id: newId, member_role: memberRole });
    if (mem.error && mem.error.code !== '23505') return json({ error: `Invited, but adding to the lab failed: ${mem.error.message}` }, 500);
  }

  await serviceClient.from('audit_log').insert({
    actor_id: userId, action: 'invite', entity: 'auth.users', entity_id: newId,
    details: { role, lab_id: body.labId ?? null, member_role: body.labId ? memberRole : null },
  });
  return json({ ok: true, userId: newId });
});
