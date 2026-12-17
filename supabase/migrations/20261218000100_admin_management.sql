-- Production admin tools: manage labs, lab membership and professional verification from the app
-- (no SQL needed after the first admin is set), and show emails to admins.

-- ---------- email on profiles (admins need to see who is who) ----------
alter table public.profiles add column if not exists email text;
update public.profiles p set email = u.email from auth.users u where u.id = p.id and p.email is null;

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  wanted text := lower(coalesce(new.raw_user_meta_data ->> 'requested_role', 'patient'));
begin
  insert into public.profiles (id, email, full_name, role, requested_role, verification)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when wanted = 'student' then 'student'::public.app_role else 'patient'::public.app_role end,
    case when wanted in ('patient', 'student', 'professional') then wanted::public.app_role else null end,
    case when wanted = 'professional' then 'pending'::public.verification_status else 'not_required'::public.verification_status end
  );
  return new;
end $$;

-- Users must not be able to change their own email copy either (auth.users is the source of truth).
create or replace function public.guard_profile_privileges()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and (new.role is distinct from old.role
          or new.verification is distinct from old.verification
          or new.admin_level is distinct from old.admin_level
          or new.requested_role is distinct from old.requested_role
          or new.email is distinct from old.email) then
    raise exception 'Only an admin can change role, verification, admin level or email' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ---------- admins manage labs and membership ----------
grant insert, update on public.labs to authenticated;
grant insert, delete on public.lab_members to authenticated;

create policy "admins create labs" on public.labs for insert to authenticated with check (public.is_admin());
create policy "admins rename labs" on public.labs for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins add members" on public.lab_members for insert to authenticated with check (public.is_admin());
create policy "admins remove members" on public.lab_members for delete to authenticated using (public.is_admin());

-- ---------- a member's own lab list (for the lab picker), even before they are verified ----------
create or replace function public.my_labs()
returns table (lab_id uuid, name text, member_role public.lab_member_role)
language sql stable security definer set search_path = public
as $$
  select l.id, l.name, m.member_role
  from public.lab_members m join public.labs l on l.id = m.lab_id
  where m.user_id = auth.uid()
  order by l.name
$$;
revoke all on function public.my_labs() from public, anon;
grant execute on function public.my_labs() to authenticated;

-- ---------- colleagues in the same lab can see each other's names (audit trails show who signed off) ----------
create or replace function public.shares_lab_with(p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.lab_members me join public.lab_members them on them.lab_id = me.lab_id
    where me.user_id = auth.uid() and them.user_id = p_user
  )
$$;
grant execute on function public.shares_lab_with(uuid) to authenticated;

create policy "lab colleagues see each other" on public.profiles for select to authenticated using (public.shares_lab_with(id));
