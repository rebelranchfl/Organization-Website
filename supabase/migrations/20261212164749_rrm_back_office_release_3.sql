-- RRM Back Office release 3: verifier round 3 (R3-1 strict timestamps, R3-2 rebuild fidelity for templates 1-4).
-- AI-Agent: Claude (claude-opus-5-5) · Session: RRM Back Office — Build back office Kanban and confirmations (2026-12-12)
create or replace function public.rrm_bo_confirm_task(p_task_id bigint, p_entries jsonb, p_entity_code text default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me text := rrm_operations.require_confirmer(); s rrm_operations.tasks; x jsonb;
begin
  select * into s from rrm_operations.tasks where id = p_task_id for update;
  if not found then raise exception 'Task not found'; end if;
  if s.status not in ('scheduled','exception','completed') then raise exception 'This task is % and cannot take labor', s.status; end if;
  if s.work_date > rrm_operations.today_et() then raise exception 'Future tasks cannot be confirmed'; end if;
  if jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) = 0 then
    raise exception 'Add at least one person with a start and end time';
  end if;
  for x in select * from jsonb_array_elements(p_entries) loop
    if coalesce(x ->> 'started_at', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}(:?[0-9]{2})?)$'
       or coalesce(x ->> 'ended_at', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' then
      raise exception 'Start and end times must be a full date and time with a time zone offset';
    end if;
    if (((x ->> 'started_at')::timestamptz) at time zone 'America/New_York')::date < s.work_date then
      raise exception 'Time entries cannot start before the task''s scheduled date (%)', s.work_date;
    end if;
    insert into rrm_operations.labor_entries(task_id, person_code, started_at, ended_at, times_prefilled_unchanged, confirmed_by, confirmed_by_person, notes)
    values (p_task_id, x ->> 'person_code', (x ->> 'started_at')::timestamptz, (x ->> 'ended_at')::timestamptz,
            coalesce((x ->> 'prefilled_unchanged')::boolean, false), (select auth.uid()), me, nullif(trim(p_notes), ''));
  end loop;
  perform rrm_operations.recompute_task(p_task_id);
  if p_entity_code is not null and p_entity_code <> '' then
    update rrm_operations.tasks set entity_code = p_entity_code where id = p_task_id;
  end if;
  if nullif(trim(p_notes), '') is not null then
    update rrm_operations.tasks set notes = concat_ws('; ', notes, trim(p_notes)) where id = p_task_id;
  end if;
  return public.rrm_bo_task(p_task_id);
end $$;

-- R3-2: templates 1-4 exist from the foundation migration with draft values; bring them to the
-- production values on a fresh rebuild. No change (and no audit row) where values already match.
insert into rrm_operations.templates
  (id, entity_code, title, category, primary_person, backup_person, standard_minutes, weekdays, active, recurrence,
   min_days, max_days, last_reported_rotation, next_planned_date, temporary, parent_template_id, review_on, expires_on, end_reason)
overriding system value values
  (1, null, 'Morning feeding and watering', 'animal care', null, null, 120, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, false, null, null, null, null),
  (2, null, 'Evening feeding and watering', 'animal care', null, null, 120, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, false, null, null, null, null),
  (3, null, 'Animal condition monitoring', 'animal care', null, null, null, '{0,1,2,3,4,5,6}', true, 'subtask', null, null, null, null, false, 1, null, null, null),
  (4, null, 'Enclosure inspection', 'maintenance', null, null, null, '{0,1,2,3,4,5,6}', true, 'subtask', null, null, null, null, false, 1, null, null, null)
on conflict (id) do update set standard_minutes = excluded.standard_minutes, active = excluded.active,
  recurrence = excluded.recurrence, parent_template_id = excluded.parent_template_id
where (rrm_operations.templates.standard_minutes, rrm_operations.templates.active, rrm_operations.templates.recurrence, rrm_operations.templates.parent_template_id)
  is distinct from (excluded.standard_minutes, excluded.active, excluded.recurrence, excluded.parent_template_id);
