-- Row-level security. Default deny: anon gets nothing; authenticated gets only what a policy allows.
-- The server functions use the service_role key, which bypasses RLS, and are the only writers of evaluations and ai_explanations.

alter table public.profiles enable row level security;
alter table public.labs enable row level security;
alter table public.lab_members enable row level security;
alter table public.admin_invitations enable row level security;
alter table public.patients enable row level security;
alter table public.lab_reports enable row level security;
alter table public.lab_results enable row level security;
alter table public.evaluations enable row level security;
alter table public.review_actions enable row level security;
alter table public.ai_explanations enable row level security;
alter table public.audit_log enable row level security;

-- Explicit grants (no access for anon).
revoke all on all tables in schema public from anon;
grant usage on schema public to authenticated, service_role;
grant select, update on public.profiles to authenticated;
grant select on public.labs, public.lab_members to authenticated;
grant select, insert, update on public.admin_invitations to authenticated;
grant select, insert on public.patients, public.lab_reports, public.lab_results to authenticated;
grant select on public.evaluations, public.ai_explanations, public.audit_log to authenticated;
grant select, insert on public.review_actions to authenticated;
grant all on all tables in schema public to service_role;
grant execute on function public.current_app_role(), public.is_admin(), public.is_lab_member(uuid),
  public.lab_of_report(uuid), public.lab_of_evaluation(uuid) to authenticated, service_role;

-- profiles
create policy "read own profile" on public.profiles for select to authenticated using (id = auth.uid() or public.is_admin());
create policy "update own name; admins update anyone" on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

-- labs & membership
create policy "members see their labs" on public.labs for select to authenticated using (public.is_lab_member(id) or public.is_admin());
create policy "members see co-members" on public.lab_members for select to authenticated using (public.is_lab_member(lab_id) or public.is_admin());

-- admin invitations: admins only
create policy "admins read invitations" on public.admin_invitations for select to authenticated using (public.is_admin());
create policy "admins create invitations as themselves" on public.admin_invitations for insert to authenticated
  with check (public.is_admin() and invited_by = auth.uid());
create policy "admins revoke invitations" on public.admin_invitations for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- patients / reports / results: verified members of the lab
create policy "lab members read patients" on public.patients for select to authenticated using (public.is_lab_member(lab_id));
create policy "lab members add patients" on public.patients for insert to authenticated with check (public.is_lab_member(lab_id));
create policy "lab members read reports" on public.lab_reports for select to authenticated using (public.is_lab_member(lab_id));
create policy "lab members add reports" on public.lab_reports for insert to authenticated
  with check (public.is_lab_member(lab_id) and created_by = auth.uid());
create policy "lab members read results" on public.lab_results for select to authenticated using (public.is_lab_member(public.lab_of_report(report_id)));
create policy "lab members add results" on public.lab_results for insert to authenticated with check (public.is_lab_member(public.lab_of_report(report_id)));

-- evaluations & AI explanations: read by lab members; written only by the server (service_role)
create policy "lab members read evaluations" on public.evaluations for select to authenticated using (public.is_lab_member(public.lab_of_report(report_id)));
create policy "lab members read explanations" on public.ai_explanations for select to authenticated using (public.is_lab_member(public.lab_of_evaluation(evaluation_id)));

-- review actions: members record their own actions
create policy "lab members read reviews" on public.review_actions for select to authenticated using (public.is_lab_member(public.lab_of_evaluation(evaluation_id)));
create policy "lab members add own reviews" on public.review_actions for insert to authenticated
  with check (reviewer_id = auth.uid() and public.is_lab_member(public.lab_of_evaluation(evaluation_id)));

-- audit log: admins only
create policy "admins read audit log" on public.audit_log for select to authenticated using (public.is_admin());
