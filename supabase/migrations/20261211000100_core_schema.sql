-- AetherMed core schema (labs, patients, reports, results, evaluations, reviews, AI explanations, audit).
-- Privacy by design: no patient names, phone numbers or addresses are stored here. Patients are identified
-- only by the lab's own pseudonymous reference (external_ref); the link to a real person stays in the lab's system.

-- ---------- types ----------
create type public.app_role as enum ('patient', 'student', 'professional', 'admin');
create type public.verification_status as enum ('not_required', 'pending', 'verified', 'rejected');
create type public.lab_decision as enum ('auto-verify', 'needs-review', 'recollect', 'critical-call');
create type public.review_action_type as enum ('released', 'recollect_requested', 'clinician_called', 'held', 'comment');
create type public.lab_member_role as enum ('scientist', 'pathologist', 'manager');
create type public.admin_level as enum ('super_admin', 'content_admin', 'support');

-- ---------- people ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  role public.app_role not null default 'patient',
  requested_role public.app_role,
  verification public.verification_status not null default 'not_required',
  admin_level public.admin_level,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_level_only_for_admins check (admin_level is null or role = 'admin')
);
comment on table public.profiles is 'One row per auth user. role can only be changed by an admin (see trigger guard_profile_privileges).';

create table public.labs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  country_code char(2) not null default 'NG',
  created_at timestamptz not null default now()
);

create table public.lab_members (
  lab_id uuid not null references public.labs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  member_role public.lab_member_role not null default 'scientist',
  added_at timestamptz not null default now(),
  primary key (lab_id, user_id)
);

create table public.admin_invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  full_name text not null,
  level public.admin_level not null default 'support',
  invited_by uuid not null references public.profiles (id),
  token_hash text not null,           -- store only a hash of the single-use token
  expires_at timestamptz not null default now() + interval '48 hours',
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index admin_invitations_open_email on public.admin_invitations (lower(email)) where accepted_at is null and revoked_at is null;

-- ---------- lab data ----------
create table public.patients (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete restrict,
  external_ref text not null check (length(external_ref) between 1 and 64),
  sex char(1) not null check (sex in ('F', 'M')),
  duffy_null boolean,
  on_anticoagulant boolean not null default false,
  created_at timestamptz not null default now(),
  unique (lab_id, external_ref)
);
comment on column public.patients.external_ref is 'The lab''s own pseudonymous patient ID. Never a name or phone number.';

create table public.lab_reports (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.labs (id) on delete restrict,
  patient_id uuid not null references public.patients (id) on delete restrict,
  external_report_id text not null check (length(external_report_id) between 1 and 64),
  age_years numeric(5, 2) not null check (age_years >= 0 and age_years <= 130),
  hemolysis_index numeric,
  lipemia_index numeric,
  clotted boolean,
  hours_to_processing numeric,
  source text not null default 'csv' check (source in ('csv', 'api', 'manual')),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (lab_id, external_report_id)
);

create table public.lab_results (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.lab_reports (id) on delete cascade,
  analyte text not null check (analyte in ('K', 'NA', 'GLU', 'CREA', 'HB', 'WBC', 'ANC', 'PLT', 'INR', 'MCHC')),
  value numeric not null,
  unit text not null default '',
  collected_at timestamptz not null,
  unique (report_id, analyte)
);
create index lab_results_report on public.lab_results (report_id);
create index lab_reports_patient_time on public.lab_reports (patient_id, created_at desc);

-- ---------- decisions & audit (append-only) ----------
create table public.evaluations (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.lab_reports (id) on delete restrict,
  ruleset_version text not null,
  decision public.lab_decision not null,
  flags jsonb not null default '[]'::jsonb,
  normalized jsonb not null default '[]'::jsonb,
  evaluated_at timestamptz not null default now()
);
create index evaluations_report on public.evaluations (report_id, evaluated_at desc);
comment on table public.evaluations is 'Written only by the evaluate-report server function. Append-only.';

create table public.review_actions (
  id uuid primary key default gen_random_uuid(),
  evaluation_id uuid not null references public.evaluations (id) on delete restrict,
  reviewer_id uuid not null references public.profiles (id),
  action public.review_action_type not null,
  note text not null default '',
  call_details jsonb,  -- for clinician_called: {"called": "Dr X", "at": "...", "read_back": true}
  created_at timestamptz not null default now(),
  constraint call_needs_details check (action <> 'clinician_called' or call_details is not null)
);

create table public.ai_explanations (
  id uuid primary key default gen_random_uuid(),
  evaluation_id uuid not null references public.evaluations (id) on delete restrict,
  audience text not null check (audience in ('patient', 'clinician')),
  model text not null,
  prompt_version text not null,
  library_version text not null,
  input jsonb not null,           -- the de-identified payload actually sent
  output jsonb,                   -- null when the output failed the guardrails
  check_problems jsonb not null default '[]'::jsonb,
  stop_reason text,
  usage jsonb,
  requested_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index audit_log_entity on public.audit_log (entity, entity_id);
