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
    await expect(as(PRO, `insert into public.review_actions (evaluation_id, reviewer_id, action) values ($1, $2, 'clinician_called')`, [e.id, PRO])).rejects.toThrow(/read-back|call_needs_details/);
    await as(PRO, `insert into public.review_actions (evaluation_id, reviewer_id, action, call_details) values ($1, $2, 'clinician_called', '{"called":"Dr X","read_back":true}')`, [e.id, PRO]);
    // releasing in someone else's name (with a valid note) must be stopped by row-level security
    await expect(as(PRO, `insert into public.review_actions (evaluation_id, reviewer_id, action, note) values ($1, $2, 'released', 'ok')`, [e.id, ADMIN])).rejects.toThrow(/row-level security/);
  });

  it('admins manage invitations; others cannot', async () => {
    const [inv] = await as<{ id: string }>(ADMIN, `insert into public.admin_invitations (email, full_name, level, invited_by, token_hash) values ('ada@example.org', 'Ada N', 'support', $1, 'hash') returning id`, [ADMIN]);
    await expect(as(PRO, `insert into public.admin_invitations (email, full_name, invited_by, token_hash) values ('x@example.org', 'X', $1, 'h')`, [PRO])).rejects.toThrow(/row-level security/);
    await as(ADMIN, `update public.admin_invitations set revoked_at = now() where id = $1`, [inv.id]);
    expect(await as(PRO, `select * from public.admin_invitations`)).toHaveLength(0);
  });

  describe('atomic import (import_lab_report)', () => {
    const report = (id: string, results: object[]) => JSON.stringify({
      id, patient: { id: 'P-ATOM', sex: 'M', ageYears: 50, onAnticoagulant: true }, sample: { hemolysisIndex: 12 }, results,
    });
    const K = { analyte: 'K', value: 4.4, unit: 'mmol/L', collectedAt: '2026-12-17T08:00:00Z' };

    it('creates patient, report and results together, and is idempotent', async () => {
      const [a] = await as<{ r: { created: boolean; report_id: string } }>(PRO, `select public.import_lab_report($1, $2::jsonb) as r`, [LAB, report('R-ATOM-1', [K])]);
      expect(a.r.created).toBe(true);
      const [b] = await as<{ r: { created: boolean; report_id: string } }>(PRO, `select public.import_lab_report($1, $2::jsonb) as r`, [LAB, report('R-ATOM-1', [K])]);
      expect(b.r).toMatchObject({ created: false, report_id: a.r.report_id });
      const rows = await as<{ n: number }>(PRO, `select count(*)::int as n from public.lab_results where report_id = $1`, [a.r.report_id]);
      expect(rows[0].n).toBe(1);
    });

    it('rolls back everything when one result is invalid', async () => {
      const bad = { ...K, analyte: 'XYZ' };
      await expect(as(PRO, `select public.import_lab_report($1, $2::jsonb)`, [LAB, report('R-ATOM-2', [K, bad])])).rejects.toThrow(/lab_results_analyte_check/);
      expect(await as(PRO, `select id from public.lab_reports where external_report_id = 'R-ATOM-2'`)).toHaveLength(0);
    });

    it('still respects lab membership', async () => {
      await expect(as(OUTSIDER, `select public.import_lab_report($1, $2::jsonb)`, [LAB, report('R-ATOM-3', [K])])).rejects.toThrow(/row-level security/);
      await expect(as('anon', `select public.import_lab_report($1, $2::jsonb)`, [LAB, report('R-ATOM-4', [K])])).rejects.toThrow(/permission denied/);
    });
  });

  describe('review sign-off rules (enforce_review_rules)', () => {
    const newEvaluation = async (decision: string) => {
      const [r] = await as<{ r: { report_id: string } }>(PRO, `select public.import_lab_report($1, $2::jsonb) as r`, [LAB, JSON.stringify({
        id: `R-REV-${decision}-${Math.random().toString(36).slice(2, 7)}`, patient: { id: 'P-REV', sex: 'F', ageYears: 40 }, sample: {},
        results: [{ analyte: 'NA', value: 140, unit: 'mmol/L', collectedAt: '2026-12-17T08:00:00Z' }],
      })]);
      const [e] = await as<{ id: string }>('service', `insert into public.evaluations (report_id, ruleset_version, decision) values ($1, 't', $2) returning id`, [r.r.report_id, decision]);
      return e.id;
    };
    const review = (ev: string, action: string, note = '', details: object | null = null) =>
      as(PRO, `insert into public.review_actions (evaluation_id, reviewer_id, action, note, call_details) values ($1, $2, $3, $4, $5)`, [ev, PRO, action, note, details && JSON.stringify(details)]);

    it('a critical result cannot be released before a documented call with read-back', async () => {
      const ev = await newEvaluation('critical-call');
      await expect(review(ev, 'released', 'ok')).rejects.toThrow(/document the clinician call/);
      await expect(review(ev, 'clinician_called', '', { called: 'Dr B', read_back: false })).rejects.toThrow(/read-back/);
      await review(ev, 'clinician_called', '', { called: 'Dr B', at: '2026-12-17T09:00:00Z', read_back: true });
      await expect(review(ev, 'released', '')).rejects.toThrow(/review note/);
      await review(ev, 'released', 'Discussed with Dr B');
      await expect(review(ev, 'held')).rejects.toThrow(/already released/);
      await review(ev, 'comment', 'Patient informed by ward.');
      const [q] = await as<{ review_status: string }>(PRO, `select review_status from public.review_queue where evaluation_id = $1`, [ev]);
      expect(q.review_status).toBe('released');
    });

    it('a recollect result can never be released', async () => {
      const ev = await newEvaluation('recollect');
      await expect(review(ev, 'released', 'x')).rejects.toThrow(/cannot be released/);
      await review(ev, 'recollect_requested', 'New sample requested');
      const [q] = await as<{ review_status: string }>(PRO, `select review_status from public.review_queue where evaluation_id = $1`, [ev]);
      expect(q.review_status).toBe('recollect_requested');
    });

    it('the review queue only shows the caller\'s lab', async () => {
      expect((await as<{ lab_id: string }>(PRO, `select lab_id from public.review_queue`)).every((r) => r.lab_id === LAB)).toBe(true);
      expect(await as(OUTSIDER, `select * from public.review_queue`)).toHaveLength(0);
    });
  });

  describe('admin management', () => {
    it('lab colleagues can see each other\'s names, outsiders cannot', async () => {
      const COLLEAGUE = '10000000-0000-0000-0000-000000000005';
      await signUp(COLLEAGUE, { full_name: 'Col League' });
      await db.exec(`insert into public.lab_members (lab_id, user_id) values ('${LAB}', '${COLLEAGUE}')`);
      expect(await as<{ full_name: string }>(PRO, `select full_name from public.profiles where id = $1`, [COLLEAGUE])).toEqual([{ full_name: 'Col League' }]);
      expect(await as(OUTSIDER, `select full_name from public.profiles where id = $1`, [COLLEAGUE])).toHaveLength(0);
    });

    it('profiles carry the sign-up email, and users cannot change it', async () => {
      const [w] = await as<{ email: string }>(WANNABE, `select email from public.profiles where id = $1`, [WANNABE]);
      expect(w.email).toMatch(/@example\.org$/);
      await expect(as(WANNABE, `update public.profiles set email = 'x@evil.test' where id = $1`, [WANNABE])).rejects.toThrow(/Only an admin/);
    });

    it('admins create labs, add members and verify professionals; others cannot', async () => {
      const [lab] = await as<{ id: string }>(ADMIN, `insert into public.labs (name) values ('Lab C') returning id`);
      await expect(as(PRO, `insert into public.labs (name) values ('Rogue lab')`)).rejects.toThrow(/row-level security/);
      await as(ADMIN, `update public.profiles set role = 'professional', verification = 'verified' where id = $1`, [WANNABE]);
      await as(ADMIN, `insert into public.lab_members (lab_id, user_id) values ($1, $2)`, [lab.id, WANNABE]);
      await expect(as(PRO, `insert into public.lab_members (lab_id, user_id) values ($1, $2)`, [lab.id, PRO])).rejects.toThrow(/row-level security/);
      const mine = await as<{ name: string }>(WANNABE, `select name from public.my_labs()`);
      expect(mine.map((m) => m.name)).toEqual(['Lab C']);
      await as(ADMIN, `delete from public.lab_members where lab_id = $1 and user_id = $2`, [lab.id, WANNABE]);
      expect(await as(WANNABE, `select * from public.my_labs()`)).toHaveLength(0);
    });
  });
});
