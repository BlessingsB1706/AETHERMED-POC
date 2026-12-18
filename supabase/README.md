# AetherMed backend (Supabase)

> **Going live? Follow [`GO-LIVE.md`](../GO-LIVE.md)**: the full checklist covering database, functions, auth settings, Vercel and first admin. This page is the technical reference.

Everything here is ready, and tested locally, but **not deployed**. Run it when you're ready; nothing in the live app depends on it yet.

| Path | What it is |
|---|---|
| `migrations/20261211000100_core_schema.sql` | Tables: profiles, labs, members, patients (pseudonymous), reports, results, evaluations, reviews, AI explanations, audit log, admin invitations |
| `migrations/20261211000200_functions_triggers.sql` | Profile on sign-up, "no self-promotion" guard, append-only enforcement, audit triggers |
| `migrations/20261211000300_rls_policies.sql` | Row-level security: labs only see their own data; only the server writes decisions |
| `migrations/20261217000100_review_rules_atomic_import.sql` | Atomic `import_lab_report()`, review sign-off rules enforced in the database, `review_queue` view |
| `migrations/20261218000100_admin_management.sql` | Admins manage labs, members and verification from the app; emails on profiles; colleagues see each other's names |
| `migrations/20261219000100_patient_portal_learning_monitoring.sql` | Patient link codes (hashed, single-use, 7 days, 5 tries/hour), patients see only RELEASED results, de-identified teaching cases, client error log, admin health stats |
| `seed.sql` | A demo lab (local development only) |
| `functions/evaluate-report` | Runs the Layer 1 rules engine on imported results and stores the decision |
| `functions/ai-explain` | Layer 2: explains a stored decision in plain language (never changes it); patients get patient wording; 30 calls/user/hour |
| `functions/invite-user` | Admin-only email invitations (Supabase Auth); invitee arrives verified, optionally in a lab; audited. Needs `SITE_URL` |
| `functions/health` | Admin-only checks: database latency, auth, ruleset and prompt versions, AI key present, workload stats, latest app errors |
| `functions/_shared` | **Generated** copies of `REACTMOD/src/lib/labRules` and `aiExplain` (`npm run sync:shared`) |

How it was tested here:
- `REACTMOD/tests/migrations.test.ts` runs all migrations in real Postgres (PGlite) and checks the security, atomic-import, sign-off, admin, patient-portal, learning and monitoring rules (23 tests);
- both functions type-check with Deno and boot correctly.

---

## Run it: step by step (about 20 minutes)

### 1. Create the project
1. Go to supabase.com, then **New project**. Pick the region closest to your users. Save the database password in a password manager.
2. In **Project Settings → API**, note the **Project URL**, the **anon (publishable) key** and the **project ref** (the `xxxx` in `https://xxxx.supabase.co`).

### 2. Create the database (choose ONE way)

**Way A: no installs (Dashboard).** Open **SQL Editor → New query**. Paste in each file below, *in this order*, and click **Run** after each one:
1. `supabase/migrations/20261211000100_core_schema.sql`
2. `supabase/migrations/20261211000200_functions_triggers.sql`
3. `supabase/migrations/20261211000300_rls_policies.sql`
4. `supabase/migrations/20261217000100_review_rules_atomic_import.sql`
5. `supabase/migrations/20261218000100_admin_management.sql`
6. `supabase/migrations/20261219000100_patient_portal_learning_monitoring.sql`

All six should end with "Success. No rows returned".

**Way B: CLI (needed for step 4 anyway).** From the repo root:

```bash
npx supabase init
```

Answer **No** to the editor-settings questions. This only adds `supabase/config.toml`; your migrations are kept.

```bash
npx supabase login
```

```bash
npx supabase link --project-ref YOUR_PROJECT_REF
```

```bash
npx supabase db push
```

### 3. Create yourself as admin, and a lab
1. **Authentication → Users → Add user**. Create your own login, and one for a test lab scientist.
2. **SQL Editor**: run this, replacing the two emails:

```sql
-- you become super admin
update public.profiles set role = 'admin', admin_level = 'super_admin'
where id = (select id from auth.users where email = 'YOU@example.com');

-- a real lab, plus a verified scientist who belongs to it
insert into public.labs (name, country_code) values ('Pilot Lab', 'NG') returning id;  -- copy the id it returns

update public.profiles set role = 'professional', verification = 'verified'
where id = (select id from auth.users where email = 'SCIENTIST@example.com');

insert into public.lab_members (lab_id, user_id, member_role)
values ('PASTE_LAB_ID', (select id from auth.users where email = 'SCIENTIST@example.com'), 'scientist');
```

### 4. Deploy the two server functions
These need the CLI (Way B, steps `init`, `login` and `link`).

```bash
npx supabase functions deploy evaluate-report
```

```bash
npx supabase functions deploy ai-explain
```

Set the secrets. **Type them in your own terminal: never paste keys into chat, code or `VITE_*` variables.**

```bash
npx supabase secrets set ANTHROPIC_API_KEY=your-key ALLOWED_ORIGIN=https://aethermed-xi.vercel.app
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically. Optional: `AI_MODEL` (default `claude-opus-5-5`).

### 5. Smoke test (optional)
Sign in as the scientist to get a token:

```bash
curl -s "https://YOUR_PROJECT_REF.supabase.co/auth/v1/token?grant_type=password" -H "apikey: YOUR_ANON_KEY" -H "Content-Type: application/json" -d '{"email":"SCIENTIST@example.com","password":"THEIR_PASSWORD"}'
```

Copy `access_token` from the output, then import the sample CSV:

```bash
curl -s "https://YOUR_PROJECT_REF.supabase.co/functions/v1/evaluate-report?lab_id=PASTE_LAB_ID" -H "Authorization: Bearer ACCESS_TOKEN" -H "Content-Type: text/csv" --data-binary @REACTMOD/public/sample-lab-results.csv
```

Expected: 5 reports in `imported` (one `critical-call`, one `recollect`, one `needs-review`, two `auto-verify`) and 1 entry in `errors` (line 13, sex "X"). Then explain one, using an `evaluationId` from that output:

```bash
curl -s "https://YOUR_PROJECT_REF.supabase.co/functions/v1/ai-explain" -H "Authorization: Bearer ACCESS_TOKEN" -H "Content-Type: application/json" -d '{"evaluationId":"PASTE_EVALUATION_ID","audience":"patient"}'
```

**Check in the Dashboard:**
- **Table editor → evaluations** has the decisions.
- **audit_log** has one row per evaluation.
- **ai_explanations** stores exactly what was sent to the AI. Confirm there are no names or patient refs in it.

---

## Rules that keep this safe

- **No patient names, phone numbers or addresses in this database.** Only the lab's own pseudonymous `patient_ref`.
- **Decisions are written only by `evaluate-report`** (server key) and can never be edited or deleted, by anyone. A correction is a new evaluation or a review action.
- **Imports are atomic:** `import_lab_report()` stores patient, report and results in one transaction. If a request dies before the decision is stored, re-sending the same report re-evaluates it from the stored results.
- **Sign-off rules live in the database** (`enforce_review_rules`): a `recollect` result can never be released; a `critical-call` result can only be released after a documented clinician call with read-back; releasing a reviewed result needs a note; a released or recollected report accepts only comments. The app uses the same rules (`REACTMOD/src/lib/labRules/review.ts`), so it never offers an action the database would refuse.
- **The AI never sets a decision.** `ai-explain` returns the decision from the database. Outputs that fail `checkExplanation()` (missing flags, a critical result not marked urgent, diagnosis claims, medication advice) are stored for audit and **not shown**.
- **Never pass the service-role key to the browser.**
- **Editing the rules engine or AI contract:** edit in `REACTMOD/src/lib/...`, run `npm run sync:shared`, then redeploy both functions.

## Known gaps (next steps)

- **Production mode is built** (`VITE_DEMO_MODE=false`): Supabase Auth, live Lab review, live admin. It was browser-tested against a local stand-in for the Supabase API, not yet against a real project; run the GO-LIVE smoke steps on first deploy.
