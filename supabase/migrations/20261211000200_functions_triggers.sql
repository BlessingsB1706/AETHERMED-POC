-- Helpers, profile creation, privilege guard, append-only enforcement, audit triggers.

-- ---------- helpers (security definer so RLS policies can call them without recursion) ----------
create or replace function public.current_app_role()
returns public.app_role
language sql stable security definer set search_path = public
as $$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false) $$;

create or replace function public.is_lab_member(p_lab_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.lab_members m
    join public.profiles p on p.id = m.user_id
    where m.lab_id = p_lab_id and m.user_id = auth.uid()
      and p.role in ('professional', 'admin') and p.verification in ('verified', 'not_required')
  )
$$;

create or replace function public.lab_of_report(p_report_id uuid)
returns uuid
language sql stable security definer set search_path = public
as $$ select lab_id from public.lab_reports where id = p_report_id $$;

create or replace function public.lab_of_evaluation(p_evaluation_id uuid)
returns uuid
language sql stable security definer set search_path = public
as $$ select r.lab_id from public.evaluations e join public.lab_reports r on r.id = e.report_id where e.id = p_evaluation_id $$;

-- ---------- new sign-ups get a profile; privileged roles are never self-assigned ----------
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  wanted text := lower(coalesce(new.raw_user_meta_data ->> 'requested_role', 'patient'));
begin
  insert into public.profiles (id, full_name, role, requested_role, verification)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when wanted = 'student' then 'student'::public.app_role else 'patient'::public.app_role end,
    case when wanted in ('patient', 'student', 'professional') then wanted::public.app_role else null end,
    case when wanted = 'professional' then 'pending'::public.verification_status else 'not_required'::public.verification_status end
  );
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only admins (or the server, which has no auth.uid()) may change role, verification or admin level.
create or replace function public.guard_profile_privileges()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and (new.role is distinct from old.role
          or new.verification is distinct from old.verification
          or new.admin_level is distinct from old.admin_level
          or new.requested_role is distinct from old.requested_role) then
    raise exception 'Only an admin can change role, verification or admin level' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger guard_profile_privileges
  before update on public.profiles
  for each row execute function public.guard_profile_privileges();

-- ---------- append-only tables: no UPDATE or DELETE for anyone, including the server ----------
create or replace function public.forbid_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, tg_op using errcode = '42501';
end $$;

create trigger evaluations_append_only before update or delete on public.evaluations for each row execute function public.forbid_mutation();
create trigger review_actions_append_only before update or delete on public.review_actions for each row execute function public.forbid_mutation();
create trigger ai_explanations_append_only before update or delete on public.ai_explanations for each row execute function public.forbid_mutation();
create trigger audit_log_append_only before update or delete on public.audit_log for each row execute function public.forbid_mutation();

-- ---------- audit trail ----------
create or replace function public.write_audit()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.audit_log (actor_id, action, entity, entity_id, details)
  values (
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    (to_jsonb(new) ->> 'id'),
    case tg_table_name
      when 'evaluations' then jsonb_build_object('decision', to_jsonb(new) ->> 'decision', 'ruleset_version', to_jsonb(new) ->> 'ruleset_version')
      when 'review_actions' then jsonb_build_object('action', to_jsonb(new) ->> 'action', 'evaluation_id', to_jsonb(new) ->> 'evaluation_id')
      when 'profiles' then jsonb_build_object('role', to_jsonb(new) ->> 'role', 'verification', to_jsonb(new) ->> 'verification')
      else '{}'::jsonb
    end
  );
  return new;
end $$;

create trigger audit_evaluations after insert on public.evaluations for each row execute function public.write_audit();
create trigger audit_review_actions after insert on public.review_actions for each row execute function public.write_audit();
create trigger audit_ai_explanations after insert on public.ai_explanations for each row execute function public.write_audit();
create trigger audit_profiles after update on public.profiles for each row
  when (old.role is distinct from new.role or old.verification is distinct from new.verification)
  execute function public.write_audit();
