-- RRM Back Office: one-tap Done, one flag, calendar rescheduling, Undo.
-- AI-Agent: Claude (claude-opus-5-6) · Session: Back office select all, normal days and extra time (2026-12-24)
-- Owner decision 2026-12-24: tasks need a quick "I did it", one way to flag a problem, and no required
-- paperwork. Hours, reasons and notes stay available but optional. Undo replaces "are you sure".
-- Done never records labor hours. A flagged task waits for a person and is never closed automatically.

alter table rrm_operations.tasks
  add column if not exists flag text check (flag in ('attention','problem','escalated')),
  add column if not exists flag_note text,
  add column if not exists flagged_at timestamptz,
  add column if not exists flagged_by_person text references rrm_operations.people(code);

-- Closing an open task clears its flag, however it was closed.
create or replace function rrm_operations.task_clear_flag()
returns trigger language plpgsql set search_path = '' as $$
begin
  if OLD.status in ('scheduled','exception') and NEW.status not in ('scheduled','exception') then
    NEW.flag := null; NEW.flag_note := null; NEW.flagged_at := null; NEW.flagged_by_person := null;
  end if;
  return NEW;
end $$;
revoke all on function rrm_operations.task_clear_flag() from public, anon, authenticated;
drop trigger if exists task_clear_flag on rrm_operations.tasks;
create trigger task_clear_flag before update on rrm_operations.tasks for each row execute function rrm_operations.task_clear_flag();

create or replace function rrm_operations.close_normal_days()
returns integer language plpgsql set search_path = '' as $$
declare n integer;
begin
  update rrm_operations.tasks s set status = 'standard', closed_at = now(), closed_by = null
  from rrm_operations.templates t, rrm_operations.system_mode h
  where t.id = s.template_id and t.recurrence = 'daily' and s.status = 'scheduled' and s.flag is null
    and h.auto_close and s.work_date >= h.auto_from and s.work_date < rrm_operations.today_et();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function rrm_operations.close_normal_days() from public, anon, authenticated;

-- One tap: it was done. For rotations the date is the move date (today unless given) and sets the next deadline.
-- Called again on a closed rotation, it corrects the move date.
create or replace function public.rrm_bo_done(p_task_id bigint, p_date date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare s rrm_operations.tasks; d date := coalesce(p_date, rrm_operations.today_et()); rot boolean;
begin
  perform rrm_operations.require_confirmer();
  if d > rrm_operations.today_et() then raise exception 'The day it was done cannot be in the future'; end if;
  select * into s from rrm_operations.tasks where id = p_task_id for update;
  if not found then raise exception 'Task not found'; end if;
  rot := exists (select 1 from rrm_operations.templates t where t.id = s.template_id and t.recurrence = 'window');
  if s.status in ('scheduled','exception') then
    update rrm_operations.tasks set status = 'standard', closed_at = now(), closed_by = (select auth.uid()),
      actual_date = case when rot then d end where id = p_task_id;
  elsif s.status = 'standard' and rot then
    update rrm_operations.tasks set actual_date = d where id = p_task_id;
  else
    raise exception 'This task is already closed';
  end if;
end $$;

-- Undo a Done or Did not happen that has no hours on it.
create or replace function public.rrm_bo_undo(p_task_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare s rrm_operations.tasks;
begin
  perform rrm_operations.require_confirmer();
  select * into s from rrm_operations.tasks where id = p_task_id for update;
  if not found or s.status not in ('standard','not_done') then raise exception 'There is nothing to undo on this task'; end if;
  update rrm_operations.tasks set status = 'scheduled', closed_at = null, closed_by = null, actual_date = null,
    notes = nullif(regexp_replace(coalesce(notes, ''), '(; )?Not done \([^)]*\): [^;]*$', ''), '') where id = p_task_id;
  -- A move that was logged directly had no planned task behind it.
  if s.notes = 'Logged without a planned task' then delete from rrm_operations.tasks where id = p_task_id; end if;
end $$;

create or replace function public.rrm_bo_flag(p_task_id bigint, p_flag text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare me text := rrm_operations.require_confirmer(); f text := nullif(p_flag, '');
begin
  update rrm_operations.tasks set flag = f, flag_note = case when f is not null then nullif(trim(p_note), '') end,
    flagged_at = case when f is not null then now() end, flagged_by_person = case when f is not null then me end where id = p_task_id;
  if not found then raise exception 'Task not found'; end if;
end $$;

create or replace function public.rrm_bo_reschedule(p_task_id bigint, p_date date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform rrm_operations.require_confirmer();
  if p_date is null then raise exception 'Pick a date'; end if;
  update rrm_operations.tasks set work_date = p_date where id = p_task_id and status in ('scheduled','exception');
  if not found then raise exception 'Only open tasks can be rescheduled'; end if;
exception when unique_violation then raise exception 'That task is already on the schedule for that day';
end $$;

-- A rotation with no open task yet: plan it for a day, or log that it was moved on a day.
create or replace function public.rrm_bo_rotation_log(p_template_id bigint, p_date date, p_done boolean)
returns bigint language plpgsql security definer set search_path = '' as $$
declare i bigint;
begin
  perform rrm_operations.require_confirmer();
  if p_date is null then raise exception 'Pick a date'; end if;
  insert into rrm_operations.tasks(template_id, entity_code, work_date, title, category, assigned_person, planned_minutes, area, notes)
    select t.id, t.entity_code, p_date, t.title, t.category, t.primary_person, t.standard_minutes, t.area,
      case when p_done then 'Logged without a planned task' end
    from rrm_operations.templates t where t.id = p_template_id and t.recurrence = 'window' returning id into i;
  if i is null then raise exception 'This is not a rotation'; end if;
  if p_done then perform public.rrm_bo_done(i, p_date); end if;
  return i;
exception when unique_violation then raise exception 'That rotation already has an entry for that day';
end $$;

create or replace function public.rrm_bo_reminder_move(p_id bigint, p_date date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Only the owner can move reminders'; end if;
  if p_date is null then raise exception 'Pick a date'; end if;
  update rrm_operations.owner_reminders set due_date = p_date where id = p_id and done_at is null;
  if not found then raise exception 'Reminder not found'; end if;
end $$;

-- Extra work without hours: just record that it was done.
create or replace function public.rrm_bo_log_done(p_title text, p_category text, p_date date, p_area text default 'operations', p_entity_code text default null, p_notes text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare i bigint;
begin
  perform rrm_operations.require_confirmer();
  if nullif(trim(p_title), '') is null then raise exception 'Say what was done'; end if;
  if p_date is null or p_date > rrm_operations.today_et() then raise exception 'The day it was done cannot be in the future'; end if;
  insert into rrm_operations.tasks(work_date, title, category, area, entity_code, notes)
    values (p_date, left(trim(p_title), 200), coalesce(nullif(trim(p_category), ''), 'extra work'), coalesce(p_area, 'operations'), nullif(p_entity_code, ''), nullif(trim(p_notes), ''))
    returning id into i;
  perform public.rrm_bo_done(i, p_date);
  return i;
end $$;

-- Board data: flags and rotation dates for the cards and calendar.
do $do$
declare def text; a text := E'    ''routine_templates'','; begin
  def := pg_get_functiondef('public.rrm_bo_board(date,date)'::regprocedure);
  if position('''flags''' in def) = 0 then
    if (length(def) - length(replace(def, a, ''))) / length(a) <> 1 then raise exception 'Board function changed; edit does not match'; end if;
    execute replace(def, a, E'    ''flags'', coalesce((select jsonb_object_agg(s.id, jsonb_build_object(''flag'', s.flag, ''note'', s.flag_note, ''by'', s.flagged_by_person, ''at'', s.flagged_at)) from rrm_operations.tasks s where s.flag is not null), ''{}''::jsonb),\n'
      || E'    ''rotations'', coalesce((select jsonb_object_agg(r.id, jsonb_build_object(''last'', r.anchor_date, ''deadline'', r.deadline_date, ''min_days'', t.min_days)) from rrm_operations.rotation_deadlines r join rrm_operations.templates t on t.id = r.id), ''{}''::jsonb),\n' || a);
  end if;
end $do$;

revoke all on function public.rrm_bo_done(bigint, date), public.rrm_bo_undo(bigint), public.rrm_bo_flag(bigint, text, text),
  public.rrm_bo_reschedule(bigint, date), public.rrm_bo_rotation_log(bigint, date, boolean), public.rrm_bo_reminder_move(bigint, date),
  public.rrm_bo_log_done(text, text, date, text, text, text) from public, anon;
grant execute on function public.rrm_bo_done(bigint, date), public.rrm_bo_undo(bigint), public.rrm_bo_flag(bigint, text, text),
  public.rrm_bo_reschedule(bigint, date), public.rrm_bo_rotation_log(bigint, date, boolean), public.rrm_bo_reminder_move(bigint, date),
  public.rrm_bo_log_done(text, text, date, text, text, text) to authenticated;
