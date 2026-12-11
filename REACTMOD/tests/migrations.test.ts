/**
 * Runs supabase/migrations/*.sql in real Postgres (PGlite, WebAssembly) with stand-ins for
 * Supabase's auth schema and roles, then checks that the security rules actually hold.
 */
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const dir = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url));
const LAB = '00000000-0000-0000-0000-0000000000aa';
const OTHER_LAB = '00000000-0000-0000-0000-0000000000bb';
const ADMIN = '10000000-0000-0000-0000-000000000001';
const PRO = '10000000-0000-0000-0000-000000000002';
const OUTSIDER = '10000000-0000-0000-0000-000000000003';
const WANNABE = '10000000-0000-0000-0000-000000000004';

const SUPABASE_STUBS = `
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}');
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`;

let db: PGlite;

/** Run SQL as a signed-in user (RLS applies), as the server (service_role), or as anon. */
async function as<T>(who: string | 'service' | 'anon', sql: string, params: unknown[] = []) {
  const role = who === 'service' ? 'service_role' : who === 'anon' ? 'anon' : 'authenticated';
  const sub = who === 'service' || who === 'anon' ? '' : who;
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub]);
  await db.exec(`set role ${role}`);
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}

const signUp = (id: string, meta: object) =>
  db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${id.slice(-4)}@example.org`, JSON.stringify(meta)]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SUPABASE_STUBS);
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(dir + f, 'utf8'));
  }
  await signUp(ADMIN, { full_name: 'Ada Admin' });
  await signUp(PRO, { full_name: 'Dr Pro', requested_role: 'professional' });
  await signUp(OUTSIDER, { full_name: 'Out Sider', requested_role: 'professional' });
  await signUp(WANNABE, { full_name: 'Wanna Be', requested_role: 'admin' });
  // Bootstrap, as the README tells the owner to do once in the SQL editor:
  await db.exec(`update public.profiles set role = 'admin', admin_level = 'super_admin' where id = '${ADMIN}'`);
  await db.exec(`insert into public.labs (id, name) values ('${LAB}', 'Lab A'), ('${OTHER_LAB}', 'Lab B')`);
  await db.exec(`update public.profiles set role = 'professional', verification = 'verified' where id in ('${PRO}', '${OUTSIDER}')`);
  await db.exec(`insert into public.lab_members (lab_id, user_id) values ('${LAB}', '${PRO}'), ('${OTHER_LAB}', '${OUTSIDER}')`);
}, 60_000);

describe('supabase migrations', () => {
  it('sign-up never grants a privileged role', async () => {
    const [w] = await as<{ role: string; requested_role: string | null; verification: string }>('service', `select role, requested_role, verification from public.profiles where id = $1`, [WANNABE]);
    expect(w).toEqual({ role: 'patient', requested_role: null, verification: 'not_required' });
  });

  it('users cannot promote themselves', async () => {
    await expect(as(WANNABE, `update public.profiles set role = 'admin' where id = $1`, [WANNABE])).rejects.toThrow(/Only an admin/);
    await as(WANNABE, `update public.profiles set full_name = 'New Name' where id = $1`, [WANNABE]); // allowed
    const [w] = await as<{ full_name: string }>(WANNABE, `select full_name from public.profiles where id = $1`, [WANNABE]);
    expect(w.full_name).toBe('New Name');
  });

  it('anon sees nothing', async () => {
    await expect(as('anon', `select * from public.profiles`)).rejects.toThrow(/permission denied/);
  });

  it('a verified lab member can import a report for their own lab only', async () => {
    const [p] = await as<{ id: string }>(PRO, `insert into public.patients (lab_id, external_ref, sex) values ($1, 'P-001', 'F') returning id`, [LAB]);
    const [r] = await as<{ id: string }>(PRO, `insert into public.lab_reports (lab_id, patient_id, external_report_id, age_years, created_by) values ($1, $2, 'R-001', 34, $3) returning id`, [LAB, p.id, PRO]);
    await as(PRO, `insert into public.lab_results (report_id, analyte, value, unit, collected_at) values ($1, 'K', 6.6, 'mmol/L', now())`, [r.id]);
    await expect(as(PRO, `insert into public.patients (lab_id, external_ref, sex) values ($1, 'P-x', 'F')`, [OTHER_LAB])).rejects.toThrow(/row-level security/);
    expect(await as(OUTSIDER, `select * from public.lab_reports`)).toHaveLength(0); // other lab can't see it
  });

  it('only the server can write evaluations, and they are append-only and audited', async () => {
    const [r] = await as<{ id: string }>('service', `select id from public.lab_reports where external_report_id = 'R-001'`);
    await expect(as(PRO, `insert into public.evaluations (report_id, ruleset_version, decision) values ($1, 'x', 'auto-verify')`, [r.id])).rejects.toThrow(/permission denied/);
    const [e] = await as<{ id: string }>('service', `insert into public.evaluations (report_id, ruleset_version, decision, flags) values ($1, '2026.12-demo.2', 'critical-call', '[{"ruleId":"K.critical.high"}]') returning id`, [r.id]);
    await expect(as('service', `update public.evaluations set decision = 'auto-verify' where id = $1`, [e.id])).rejects.toThrow(/append-only/);
    await expect(as('service', `delete from public.evaluations where id = $1`, [e.id])).rejects.toThrow(/append-only/);
    expect(await as(PRO, `select id from public.evaluations where id = $1`, [e.id])).toHaveLength(1);
    expect(await as(OUTSIDER, `select id from public.evaluations where id = $1`, [e.id])).toHaveLength(0);
    const audit = await as<{ action: string; details: { decision: string } }>(ADMIN, `select action, details from public.audit_log where entity = 'evaluations' and entity_id = $1`, [e.id]);
    expect(audit[0].details.decision).toBe('critical-call');
    expect(await as(PRO, `select * from public.audit_log`)).toHaveLength(0); // non-admins can't read audit
  });

  it('a clinician call must be documented, and reviews are recorded as the reviewer', async () => {
    const [e] = await as<{ id: string }>('service', `select id from public.evaluations limit 1`);
    await expect(as(PRO, `insert into public.review_actions (evaluation_id, reviewer_id, action) values ($1, $2, 'clinician_called')`, [e.id, PRO])).rejects.toThrow(/call_needs_details/);
    await as(PRO, `insert into public.review_actions (evaluation_id, reviewer_id, action, call_details) values ($1, $2, 'clinician_called', '{"called":"Dr X","read_back":true}')`, [e.id, PRO]);
    await expect(as(PRO, `insert into public.review_actions (evaluation_id, reviewer_id, action) values ($1, $2, 'released')`, [e.id, ADMIN])).rejects.toThrow(/row-level security/);
  });

  it('admins manage invitations; others cannot', async () => {
    const [inv] = await as<{ id: string }>(ADMIN, `insert into public.admin_invitations (email, full_name, level, invited_by, token_hash) values ('ada@example.org', 'Ada N', 'support', $1, 'hash') returning id`, [ADMIN]);
    await expect(as(PRO, `insert into public.admin_invitations (email, full_name, invited_by, token_hash) values ('x@example.org', 'X', $1, 'h')`, [PRO])).rejects.toThrow(/row-level security/);
    await as(ADMIN, `update public.admin_invitations set revoked_at = now() where id = $1`, [inv.id]);
    expect(await as(PRO, `select * from public.admin_invitations`)).toHaveLength(0);
  });
});
