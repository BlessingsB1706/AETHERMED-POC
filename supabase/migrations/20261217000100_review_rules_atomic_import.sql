-- 1. import_lab_report(): patient + report + results in ONE transaction (no half-imported reports).
-- 2. enforce_review_rules: the review sign-off rules from REACTMOD/src/lib/labRules/review.ts, enforced in the database.
-- 3. review_queue: one row per evaluation with its latest review status (respects RLS of the caller).

-- ---------- 1. atomic import ----------
-- SECURITY INVOKER: runs as the calling user, so row-level security still decides which lab they may write to.
create or replace function public.import_lab_report(p_lab_id uuid, p_report jsonb)
returns jsonb
language plpgsql security invoker set search_path = public
as $$
declare
  v_patient_id uuid;
  v_sex char(1);
  v_report_id uuid;
begin
  if jsonb_typeof(p_report -> 'results') is distinct from 'array' or jsonb_array_length(p_report -> 'results') = 0 then
    raise exception 'report % has no results', p_report ->> 'id' using errcode = '22023';
  end if;

  select id, sex into v_patient_id, v_sex
  from public.patients where lab_id = p_lab_id and external_ref = p_report #>> '{patient,id}';

  if v_patient_id is null then
    insert into public.patients (lab_id, external_ref, sex, duffy_null, on_anticoagulant)
    values (p_lab_id, p_report #>> '{patient,id}', p_report #>> '{patient,sex}',
            (p_report #>> '{patient,duffyNull}')::boolean,
            coalesce((p_report #>> '{patient,onAnticoagulant}')::boolean, false))
    returning id into v_patient_id;
  elsif v_sex <> p_report #>> '{patient,sex}' then
    raise exception 'patient % is stored as sex %', p_report #>> '{patient,id}', v_sex using errcode = '22023';
  end if;

  select id into v_report_id from public.lab_reports where lab_id = p_lab_id and external_report_id = p_report ->> 'id';
  if v_report_id is not null then
    return jsonb_build_object('report_id', v_report_id, 'patient_id', v_patient_id, 'created', false);
  end if;

  insert into public.lab_reports (lab_id, patient_id, external_report_id, age_years, hemolysis_index, lipemia_index,
                                  clotted, hours_to_processing, source, created_by)
  values (p_lab_id, v_patient_id, p_report ->> 'id', (p_report #>> '{patient,ageYears}')::numeric,
          (p_report #>> '{sample,hemolysisIndex}')::numeric, (p_report #>> '{sample,lipemiaIndex}')::numeric,
          (p_report #>> '{sample,clotted}')::boolean, (p_report #>> '{sample,hoursToProcessing}')::numeric,
          'csv', auth.uid())
  returning id into v_report_id;

  insert into public.lab_results (report_id, analyte, value, unit, collected_at)
  select v_report_id, r ->> 'analyte', (r ->> 'value')::numeric, coalesce(r ->> 'unit', ''), (r ->> 'collectedAt')::timestamptz
  from jsonb_array_elements(p_report -> 'results') as r;

  return jsonb_build_object('report_id', v_report_id, 'patient_id', v_patient_id, 'created', true);
end $$;

revoke all on function public.import_lab_report(uuid, jsonb) from public, anon;
grant execute on function public.import_lab_report(uuid, jsonb) to authenticated;

-- ---------- 2. review rules ----------
create or replace function public.enforce_review_rules()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_decision public.lab_decision;
  v_final public.review_action_type;
begin
  select decision into v_decision from public.evaluations where id = new.evaluation_id;

  select action into v_final from public.review_actions
  where evaluation_id = new.evaluation_id and action in ('released', 'recollect_requested')
  order by created_at desc limit 1;

  if v_final is not null and new.action <> 'comment' then
    raise exception 'report already %; only comments can be added', v_final using errcode = '23514';
  end if;
  if new.action = 'comment' and length(trim(new.note)) = 0 then
    raise exception 'a comment needs text' using errcode = '23514';
  end if;
  if new.action = 'clinician_called' and (
       coalesce(trim(new.call_details ->> 'called'), '') = ''
       or (new.call_details ->> 'read_back') is distinct from 'true') then
    raise exception 'a clinician call needs who was called and a confirmed read-back' using errcode = '23514';
  end if;
  if new.action = 'released' then
    if v_decision = 'recollect' then
      raise exception 'results flagged for recollection cannot be released' using errcode = '23514';
    end if;
    if v_decision = 'critical-call' and not exists (
         select 1 from public.review_actions
         where evaluation_id = new.evaluation_id and action = 'clinician_called'
           and (call_details ->> 'read_back') = 'true') then
      raise exception 'document the clinician call (with read-back) before releasing a critical result' using errcode = '23514';
    end if;
    if v_decision in ('needs-review', 'critical-call') and length(trim(new.note)) = 0 then
      raise exception 'add a review note before releasing' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

create trigger enforce_review_rules
  before insert on public.review_actions
  for each row execute function public.enforce_review_rules();

-- ---------- 3. review queue ----------
create view public.review_queue
with (security_invoker = true) as
select
  e.id as evaluation_id,
  r.id as report_id,
  r.lab_id,
  r.external_report_id,
  p.external_ref as patient_ref,
  e.decision,
  e.ruleset_version,
  jsonb_array_length(e.flags) as flag_count,
  e.evaluated_at,
  coalesce(
    (select ra.action::text from public.review_actions ra
     where ra.evaluation_id = e.id and ra.action in ('released', 'recollect_requested')
     order by ra.created_at desc limit 1),
    case when exists (select 1 from public.review_actions ra where ra.evaluation_id = e.id and ra.action = 'held') then 'held' end,
    'pending'
  ) as review_status,
  (select max(ra.created_at) from public.review_actions ra where ra.evaluation_id = e.id) as last_action_at
from public.evaluations e
join public.lab_reports r on r.id = e.report_id
join public.patients p on p.id = r.patient_id;

grant select on public.review_queue to authenticated;
