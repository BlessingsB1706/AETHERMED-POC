# Going live: production checklist

AetherMed runs in two modes from the same code:

| | **Demo (your POC)** | **Production** |
|---|---|---|
| Login | Role picker, no password | Real email + password, password reset, email confirmation |
| Data | Sample cases in the browser | Your Supabase database (row-level security per lab) |
| Lab decisions | Rules engine in the browser | Rules engine on the server (`evaluate-report`), stored, append-only |
| Sign-off | Kept in the page | Saved to the database; rules enforced by a trigger |
| AI explain | Rule-based stand-in | Real model via `ai-explain` (de-identified, guardrail-checked) |
| Pages shown | Everything | Only pages backed by real data (others say "coming soon") |
| Switch | `VITE_DEMO_MODE=true` (default) | `VITE_DEMO_MODE=false` + Supabase URL + anon key |

**Keep your current Vercel site as the demo.** Production is a *second* Vercel project from the same repo, with different environment variables.

---

## Steps (about 30 minutes)

### 1. Supabase project
Create a project at supabase.com, choosing the region nearest your users. From **Project Settings → API**, copy:
- the **Project URL**;
- the **anon / publishable key**;
- the **project ref**.

### 2. Database: run the 6 migrations
**Dashboard → SQL Editor**: paste and run each file **in this order**:
1. `supabase/migrations/20261211000100_core_schema.sql`
2. `supabase/migrations/20261211000200_functions_triggers.sql`
3. `supabase/migrations/20261211000300_rls_policies.sql`
4. `supabase/migrations/20261217000100_review_rules_atomic_import.sql`
5. `supabase/migrations/20261218000100_admin_management.sql`
6. `supabase/migrations/20261219000100_patient_portal_learning_monitoring.sql`

Or, from the repo root with the CLI (`npx supabase init` once, answering No to the editor prompts):

```bash
npx supabase login
```

```bash
npx supabase link --project-ref YOUR_PROJECT_REF
```

```bash
npx supabase db push
```

### 3. Server functions (rules engine, AI, invitations, health)
These need the CLI steps above (`init`, `login`, `link`). This deploys all four (`evaluate-report`, `ai-explain`, `invite-user`, `health`):

```bash
npx supabase functions deploy
```

Then set the secrets **in your own terminal**. Never paste keys into chat, code or `VITE_*` variables.

```bash
npx supabase secrets set ANTHROPIC_API_KEY=your-key ALLOWED_ORIGIN=https://YOUR-PRODUCTION-DOMAIN SITE_URL=https://YOUR-PRODUCTION-DOMAIN
```

### 4. Auth settings (Supabase Dashboard → Authentication)
- **URL Configuration → Site URL:** your production URL.
- **Redirect URLs:** add `https://YOUR-PRODUCTION-DOMAIN/login` and `https://YOUR-PRODUCTION-DOMAIN/reset-password`.
- **Providers → Email:** keep "Confirm email" ON.
- **Before launch:** set up custom SMTP (Authentication → Emails). The built-in sender is rate-limited and meant for testing.

### 5. Production site on Vercel
1. **Vercel → Add New → Project →** import the same GitHub repo. Root Directory stays at the repo root (`vercel.json` handles the build).
2. **Settings → Environment Variables** (Production):
   - `VITE_DEMO_MODE` = `false`
   - `VITE_SUPABASE_URL` = your Project URL
   - `VITE_SUPABASE_ANON_KEY` = your anon key (public by design: the database's row-level security protects the data)
3. **Deploy.** If you see "Setup incomplete", a variable is missing or misspelled.

On your **existing** (demo) Vercel project, optionally set `VITE_DEMO_MODE=true` explicitly. It is already the default.

### 6. Become the first admin (one SQL line, once)
Sign up on the production site with your own email, confirm it, then in **SQL Editor** run:

```sql
update public.profiles set role = 'admin', admin_level = 'super_admin'
where id = (select id from auth.users where email = 'YOU@example.com');
```

This can't be automated safely: an automatic "first sign-up becomes admin" would let whoever signs up first take over.

### 7. Everything else happens in the app
1. **Create your lab.** As admin, in **Users & labs**, create e.g. "Pilot Lab Lagos".
2. **Add staff, either way:**
   - **Invite** them by email (they arrive verified, already in the lab); or
   - they sign up as **Professional** and wait on "Verification pending" until you **Verify** them and add them to the lab.
3. **Staff work from the Work queue** (critical first) and **Lab review**:
   - import a CSV (start with the Sample CSV);
   - sign off: critical results need a documented call with read-back;
   - optionally **create a patient access code** for the lab slip, and **share** released cases to the Learning Hub.
4. **Patients** sign up, open **My results**, and enter the code. They see only released results, with an optional plain-language explanation.
5. **Students** use the **Learning Hub**: de-identified, released cases as quizzes.
6. **Admins** check **Server health** for service status, workload, AI usage and app errors.

### 8. Before real patients
- [ ] A pathologist validates every reference range, critical limit and analyser index in `REACTMOD/src/lib/labRules/ruleset.ts`, then bump `RULESET_VERSION`.
- [ ] Run the AI eval with your key: `cd REACTMOD && ANTHROPIC_API_KEY=... npm run eval:ai`. About 144 calls; the summary prints the actual cost from recorded tokens. Review every failing case.
- [ ] Privacy policy and terms published; data-processing agreements with Supabase and your AI provider; Nigeria Data Protection Act registration as needed.
- [ ] Turn on Supabase backups (Point-in-Time Recovery on paid plans).

## What is NOT in production yet (shows "coming soon")
- **Patient health dashboard**, Aether AI chat and Career Match; the professional patient directory, research and mentorship pages.
- **Admin analytics, diagnostics, content and settings.**
