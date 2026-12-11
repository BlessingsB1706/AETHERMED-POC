-- Local development seed (runs on `supabase db reset`; NOT applied by `supabase db push`).
insert into public.labs (id, name, country_code)
values ('00000000-0000-0000-0000-000000000001', 'Demo Lab (Lagos)', 'NG')
on conflict (id) do nothing;
