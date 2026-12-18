-- Patient results portal, Learning Hub, error monitoring and health statistics.

-- =====================================================================================
-- Shared helpers
-- =====================================================================================

-- A report is released when a reviewer released it and it was never sent for recollection.
create or replace function public.is_released(p_report_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
           select 1 from public.evaluations e join public.review_actions ra on ra.evaluation_id = e.id
           where e.report_id = p_report_id and ra.action = 'released')
     and not exists (
           select 1 from public.evaluations e join public.review_actions ra on ra.evaluation_id = e.id
           where e.report_id = p_report_id and ra.action = 'recollect_requested')
$$;

create or replace function public.patient_of_report(p_report_id uuid)
returns uuid
language sql stable security definer set search_path = public
as $$ select patient_id from public.lab_reports where id = p_report_id $$;

-- =====================================================================================
-- 1. Patient results portal
--    Lab staff create a one-time code for a patient; the patient enters it once to link
--    their account. Patients then see ONLY their own RELEASED results.
-- =====================================================================================

create table public.patient_link_codes (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients (id) on delete cascade,
  code_hash text not null unique,                 -- sha256 of the code; the code itself is never stored
  created_by uuid not null references public.profiles (id),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz,
  used_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.patient_accounts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  patient_id uuid not null references public.patients (id) on delete cascade,
  linked_at timestamptz not null default now(),
  primary key (user_id, patient_id)
);

create table public.link_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  ok boolean not null,
  at timestamptz not null default now()
);
create index link_attempts_user_time on public.link_attempts (user_id, at desc);

alter table public.patient_link_codes enable row level security;   -- no policies: only via functions below
alter table public.link_attempts enable row level security;        -- no policies: only via functions below
alter table public.patient_accounts enable row level security;
grant select on public.patient_accounts to authenticated;
create policy "patients see their own links" on public.patient_accounts for select to authenticated using (user_id = auth.uid());

create or replace function public.is_my_patient(p_patient_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.patient_accounts where user_id = auth.uid() and patient_id = p_patient_id) $$;

create or replace function public.link_code_hash(p_code text)
returns text
language sql immutable
as $$ select encode(sha256(convert_to(upper(replace(trim(p_code), ' ', '')), 'UTF8')), 'hex') $$;

-- Lab staff: create a single-use code (valid 7 days) for the patient on this report. Returns the code ONCE.
create or replace function public.create_patient_link_code(p_report_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_patient uuid;
  v_lab uuid;
  v_hex text := upper(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));
  v_code text;
begin
  select patient_id, lab_id into v_patient, v_lab from public.lab_reports where id = p_report_id;
  if v_patient is null or not public.is_lab_member(v_lab) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_code := substr(v_hex, 1, 4) || '-' || substr(v_hex, 5, 4) || '-' || substr(v_hex, 9, 4);
  insert into public.patient_link_codes (patient_id, code_hash, created_by)
  values (v_patient, public.link_code_hash(v_code), auth.uid());
  return v_code;
end $$;

-- Patient: claim a code. At most 5 wrong codes per hour per account.
create or replace function public.claim_patient_link(p_code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.app_role;
  v_failed int;
  v_row public.patient_link_codes;
begin
  if v_uid is null then raise exception 'sign in first' using errcode = '42501'; end if;
  select role into v_role from public.profiles where id = v_uid;
  if v_role not in ('patient', 'student') then
    raise exception 'only patient accounts can link lab results' using errcode = '42501';
  end if;
  select count(*) into v_failed from public.link_attempts where user_id = v_uid and not ok and at > now() - interval '1 hour';
  if v_failed >= 5 then
    raise exception 'too many attempts; try again in an hour' using errcode = '54000';
  end if;

  select * into v_row from public.patient_link_codes
  where code_hash = public.link_code_hash(p_code) and used_at is null and expires_at > now()
  for update;

  if not found then
    insert into public.link_attempts (user_id, ok) values (v_uid, false);   -- kept: we return, not raise
    return jsonb_build_object('ok', false, 'error', 'Code not recognised, already used or expired.');
  end if;

  update public.patient_link_codes set used_at = now(), used_by = v_uid where id = v_row.id;
  insert into public.patient_accounts (user_id, patient_id) values (v_uid, v_row.patient_id) on conflict do nothing;
  insert into public.link_attempts (user_id, ok) values (v_uid, true);
  return jsonb_build_object('ok', true, 'lab', (select l.name from public.patients p join public.labs l on l.id = p.lab_id where p.id = v_row.patient_id));
end $$;

revoke all on function public.create_patient_link_code(uuid), public.claim_patient_link(text) from public, anon;
grant execute on function public.create_patient_link_code(uuid), public.claim_patient_link(text),
  public.is_released(uuid), public.patient_of_report(uuid), public.is_my_patient(uuid) to authenticated;

-- Patients read their own released data (needed by the portal and by the ai-explain function).
create policy "patients read own record" on public.patients for select to authenticated using (public.is_my_patient(id));
create policy "patients read own released reports" on public.lab_reports for select to authenticated
  using (public.is_my_patient(patient_id) and public.is_released(id));
create policy "patients read own released results" on public.lab_results for select to authenticated
  using (public.is_my_patient(public.patient_of_report(report_id)) and public.is_released(report_id));
create policy "patients read own released evaluations" on public.evaluations for select to authenticated
  using (public.is_my_patient(public.patient_of_report(report_id)) and public.is_released(report_id));

-- The portal's single read: released reports for the signed-in patient, newest first.
create or replace function public.my_results()
returns table (evaluation_id uuid, lab_name text, released_at timestamptz, age_years numeric, sex char(1),
               duffy_null boolean, on_anticoagulant boolean, ruleset_version text, normalized jsonb)
language sql stable security definer set search_path = public
as $$
  select * from (
    select distinct on (r.id) e.id, l.name,
           (select max(ra.created_at) from public.review_actions ra where ra.evaluation_id = e.id and ra.action = 'released') as released_at,
           r.age_years, p.sex, p.duffy_null, p.on_anticoagulant, e.ruleset_version, e.normalized
    from public.patient_accounts pa
    join public.patients p on p.id = pa.patient_id
    join public.labs l on l.id = p.lab_id
    join public.lab_reports r on r.patient_id = p.id
    join public.evaluations e on e.report_id = r.id
    where pa.user_id = auth.uid() and public.is_released(r.id)
    order by r.id, e.evaluated_at desc
  ) latest
  order by latest.released_at desc nulls last
$$;
revoke all on function public.my_results() from public, anon;
grant execute on function public.my_results() to authenticated;

-- =====================================================================================
-- 2. Learning Hub: verified cases become de-identified teaching cases
-- =====================================================================================

create table public.teaching_cases (
  id uuid primary key default gen_random_uuid(),
  source_evaluation_id uuid not null unique references public.evaluations (id) on delete restrict,
  title text not null check (length(title) between 3 and 120),
  age_band text not null,
  sex char(1) not null check (sex in ('F', 'M')),
  decision public.lab_decision not null,
  results jsonb not null,      -- [{analyte, value, unit}] only: no dates, no identifiers
  flags jsonb not null,        -- [{ruleId, kind, severity, message, evidence, action}]
  ruleset_version text not null,
  created_by uuid not null references public.profiles (id),
  published_at timestamptz not null default now()
);

create table public.teaching_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  case_id uuid not null references public.teaching_cases (id) on delete cascade,
  correct boolean not null,
  answered_at timestamptz not null default now()
);

alter table public.teaching_cases enable row level security;
alter table public.teaching_attempts enable row level security;
grant select on public.teaching_cases to authenticated;
grant select, insert on public.teaching_attempts to authenticated;
create policy "learners and staff read teaching cases" on public.teaching_cases for select to authenticated
  using (public.current_app_role() in ('student', 'professional', 'admin'));
create policy "learners read own attempts" on public.teaching_attempts for select to authenticated using (user_id = auth.uid());
create policy "learners record own attempts" on public.teaching_attempts for insert to authenticated with check (user_id = auth.uid());

-- Lab staff publish a RELEASED case. Only an age band, sex, values and flags are copied.
create or replace function public.publish_teaching_case(p_evaluation_id uuid, p_title text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_report public.lab_reports;
  v_eval public.evaluations;
  v_sex char(1);
  v_age int;
  v_id uuid;
begin
  select * into v_eval from public.evaluations where id = p_evaluation_id;
  select * into v_report from public.lab_reports where id = v_eval.report_id;
  if v_report.id is null or not public.is_lab_member(v_report.lab_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not public.is_released(v_report.id) then
    raise exception 'only released cases can be shared for teaching' using errcode = '23514';
  end if;
  select sex into v_sex from public.patients where id = v_report.patient_id;
  v_age := floor(v_report.age_years)::int;
  insert into public.teaching_cases (source_evaluation_id, title, age_band, sex, decision, results, flags, ruleset_version, created_by)
  values (
    v_eval.id, trim(p_title),
    case when v_age >= 90 then '90+' when v_age < 18 then 'under 18' else (v_age / 10 * 10)::text || '–' || (v_age / 10 * 10 + 9)::text end,
    v_sex, v_eval.decision,
    coalesce((select jsonb_agg(jsonb_build_object('analyte', x ->> 'analyte', 'value', (x ->> 'value')::numeric, 'unit', x ->> 'unit'))
              from jsonb_array_elements(v_eval.normalized) x), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('ruleId', f ->> 'ruleId', 'kind', f ->> 'kind', 'severity', f ->> 'severity',
                                                  'message', f ->> 'message', 'evidence', f ->> 'evidence', 'action', f ->> 'action'))
              from jsonb_array_elements(v_eval.flags) f), '[]'::jsonb),
    v_eval.ruleset_version, auth.uid())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.publish_teaching_case(uuid, text) from public, anon;
grant execute on function public.publish_teaching_case(uuid, text) to authenticated;

-- =====================================================================================
-- 3. Monitoring: client error log and admin health statistics
-- =====================================================================================

create table public.client_errors (
  id bigint generated always as identity primary key,
  user_id uuid,
  message text not null,
  stack text,
  url text,
  release text,
  user_agent text,
  at timestamptz not null default now()
);
create index client_errors_time on public.client_errors (at desc);
alter table public.client_errors enable row level security;
grant select on public.client_errors to authenticated;
create policy "admins read client errors" on public.client_errors for select to authenticated using (public.is_admin());

-- Signed-in users report front-end errors. Max 30 per user per hour; query strings and fragments are
-- stripped from the URL (they can carry tokens); every field is length-limited.
create or replace function public.log_client_error(p_message text, p_stack text, p_url text, p_release text, p_user_agent text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then return; end if;
  if (select count(*) from public.client_errors where user_id = auth.uid() and at > now() - interval '1 hour') >= 30 then return; end if;
  insert into public.client_errors (user_id, message, stack, url, release, user_agent)
  values (auth.uid(), left(coalesce(p_message, ''), 1000), left(p_stack, 4000),
          left(split_part(split_part(coalesce(p_url, ''), '?', 1), '#', 1), 500), left(p_release, 100), left(p_user_agent, 300));
end $$;
revoke all on function public.log_client_error(text, text, text, text, text) from public, anon;
grant execute on function public.log_client_error(text, text, text, text, text) to authenticated;

-- Admin-only workload and quality numbers for the Server health page.
create or replace function public.admin_health_stats()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'admins only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'reports_24h', (select count(*) from public.lab_reports where created_at > now() - interval '24 hours'),
    'evaluations_24h', (select count(*) from public.evaluations where evaluated_at > now() - interval '24 hours'),
    'critical_unreleased', (select count(*) from public.evaluations e where e.decision = 'critical-call'
                              and not exists (select 1 from public.review_actions ra where ra.evaluation_id = e.id and ra.action in ('released', 'recollect_requested'))),
    'pending_review', (select count(*) from public.evaluations e where e.decision in ('needs-review', 'critical-call', 'recollect')
                         and not exists (select 1 from public.review_actions ra where ra.evaluation_id = e.id and ra.action in ('released', 'recollect_requested'))),
    'ai_explanations_24h', (select count(*) from public.ai_explanations where created_at > now() - interval '24 hours'),
    'ai_withheld_24h', (select count(*) from public.ai_explanations
                          where created_at > now() - interval '24 hours'
                            and (output is null or jsonb_array_length(check_problems) > 0)),
    'client_errors_24h', (select count(*) from public.client_errors where at > now() - interval '24 hours'),
    'users_total', (select count(*) from public.profiles),
    'pending_verifications', (select count(*) from public.profiles where verification = 'pending'),
    'labs_total', (select count(*) from public.labs),
    'checked_at', now()
  );
end $$;
revoke all on function public.admin_health_stats() from public, anon;
grant execute on function public.admin_health_stats() to authenticated;
