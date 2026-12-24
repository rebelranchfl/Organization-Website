-- RRM Back Office: normal operating days, bulk actions and extra time.
-- AI-Agent: Claude (claude-opus-5-6) · Session: Back office select all, normal days and extra time (2026-12-24)
--
-- Owner decision 2026-12-24: operations run 6 AM to 6 PM every day. A normal day must not need a
-- sign-off; people record what is different (did not happen, extra time).
--
-- New task status 'standard' (shown as "normal operations"):
--   * It says routine work is treated as done in normal hours. It is NOT a labor record: it holds no
--     person, no start or end time and no actual minutes, and it never adds to confirmed hours.
--   * closed_by is null when the nightly job closed it, or the account that closed it by hand.
--   * Only daily routine tasks close automatically, and only from auto_from forward. Older open tasks
--     wait for a person. Tasks marked 'exception' never close automatically.
--   * Pig and duck rotations (recurrence 'window') never close in bulk or automatically, because the
--     date of the move sets the next deadline. They need a real date (rrm_bo_rotation_moved) or times.
-- Unchanged: append-only labor entries, 7-day limit on hours, overlap check, audit chain.

-- 1. Operating hours (one row) -------------------------------------------------
create table if not exists rrm_operations.operating_hours (
  id boolean primary key default true check (id),
  opens time not null default '06:00',
  closes time not null default '18:00',
  auto_close boolean not null default true,
  auto_from date not null default (now() at time zone 'America/New_York')::date,
  updated_at timestamptz not null default now(),
  check (closes > opens)
);
alter table rrm_operations.operating_hours enable row level security;
revoke all on rrm_operations.operating_hours from public, anon, authenticated;
drop trigger if exists audit_change on rrm_operations.operating_hours;
create trigger audit_change after insert or update or delete on rrm_operations.operating_hours
  for each row execute function rrm_operations.audit_change();
insert into rrm_operations.operating_hours default values on conflict do nothing;

-- Minutes of a time entry that fall outside operating hours.
create or replace function rrm_operations.extra_minutes(p_start timestamptz, p_end timestamptz)
returns integer language sql stable set search_path = '' as $$
  select (round(extract(epoch from (p_end - p_start)) / 60) - coalesce((
    select sum(round(greatest(0, extract(epoch from (
        least(p_end, (g.d::date + h.closes) at time zone 'America/New_York')
        - greatest(p_start, (g.d::date + h.opens) at time zone 'America/New_York')))) / 60))
    from rrm_operations.operating_hours h
    cross join generate_series((p_start at time zone 'America/New_York')::date::timestamp,
                               (p_end at time zone 'America/New_York')::date::timestamp, interval '1 day') g(d)), 0))::integer
$$;
revoke all on function rrm_operations.extra_minutes(timestamptz, timestamptz) from public, anon, authenticated;

-- 2. New status ------------------------------------------------------------------
alter table rrm_operations.tasks
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid;
alter table rrm_operations.tasks drop constraint if exists tasks_status_check;
alter table rrm_operations.tasks add constraint tasks_status_check
  check (status = any (array['scheduled','completed','cancelled','exception','not_done','standard']));
alter table rrm_operations.tasks drop constraint if exists tasks_standard_has_no_labor;
alter table rrm_operations.tasks add constraint tasks_standard_has_no_labor
  check (status <> 'standard' or (closed_at is not null and actual_person is null and actual_minutes is null));

-- 3. Rotation dates count whether the move was recorded with hours or by date only --
create or replace function rrm_operations.generate_tasks(p_date date)
returns integer language plpgsql set search_path = '' as $$
declare n integer;
begin
  insert into rrm_operations.tasks(template_id, entity_code, work_date, title, category, assigned_person, planned_minutes)
  select t.id, t.entity_code, p_date, t.title, t.category, t.primary_person, t.standard_minutes
  from rrm_operations.templates t
  where t.active and (
    (t.recurrence = 'daily' and extract(dow from p_date)::int = any(t.weekdays))
    or (t.recurrence = 'window'
        and not exists (select 1 from rrm_operations.tasks s where s.template_id = t.id and s.status in ('scheduled','exception'))
        and p_date >= greatest(
          greatest(t.last_reported_rotation,
            (select max(coalesce(s.actual_date, s.work_date)) from rrm_operations.tasks s where s.template_id = t.id and s.status in ('completed','standard'))) + t.min_days,
          t.next_planned_date)))
  on conflict (template_id, work_date) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace view rrm_operations.rotation_deadlines with (security_invoker = true) as
select t.id, t.title, t.entity_code, t.primary_person, t.next_planned_date, a.anchor_date,
       a.anchor_date + t.max_days as deadline_date,
       rrm_operations.rotation_color(rrm_operations.today_et() - a.anchor_date,
         case when t.min_days = t.max_days then t.max_days - 1 else t.min_days end, t.max_days) as color
from rrm_operations.templates t
cross join lateral (
  select greatest(t.last_reported_rotation,
    (select max(coalesce(s.actual_date, s.work_date)) from rrm_operations.tasks s where s.template_id = t.id and s.status in ('completed','standard'))) as anchor_date) a
where t.active and t.recurrence = 'window';

create or replace view rrm_operations.kanban_board with (security_invoker = true) as
 WITH today AS (
         SELECT rrm_operations.today_et() AS d
        )
 SELECT 'task:'::text || s.id AS card_id,
    s.title,
    s.entity_code,
    s.work_date AS due_date,
        CASE s.status
            WHEN 'not_done'::text THEN 'not done'::text
            WHEN 'standard'::text THEN 'normal operations'::text
            ELSE s.status
        END AS status,
        CASE
            WHEN (s.status = ANY (ARRAY['scheduled'::text, 'exception'::text])) AND rd.color = 'red'::text THEN 'attention'::text
            WHEN s.status = 'exception'::text OR s.status = 'scheduled'::text AND s.work_date < today.d THEN 'attention'::text
            WHEN s.status = 'scheduled'::text AND s.work_date = today.d THEN 'review'::text
            WHEN s.status = ANY (ARRAY['completed'::text, 'standard'::text]) THEN 'completed'::text
            WHEN s.status = ANY (ARRAY['cancelled'::text, 'not_done'::text]) THEN 'inactive'::text
            ELSE 'scheduled'::text
        END AS lane,
        CASE
            WHEN (s.status = ANY (ARRAY['scheduled'::text, 'exception'::text])) AND rd.color = 'red'::text THEN 'red'::text
            WHEN s.status = 'exception'::text OR s.status = 'scheduled'::text AND s.work_date < today.d THEN 'orange'::text
            WHEN s.status = 'scheduled'::text AND s.work_date = today.d THEN 'yellow'::text
            WHEN s.status = ANY (ARRAY['completed'::text, 'standard'::text]) THEN 'green'::text
            WHEN s.status = ANY (ARRAY['cancelled'::text, 'not_done'::text]) THEN 'gray'::text
            ELSE 'blue'::text
        END AS color,
    s.planned_minutes,
    s.actual_minutes,
    s.assigned_person,
    concat_ws('; '::text, s.notes,
        CASE
            WHEN rd.id IS NOT NULL AND (s.status = ANY (ARRAY['scheduled'::text, 'exception'::text])) THEN (('Rotation baseline: '::text || COALESCE(rd.anchor_date::text, 'unknown'::text)) || ', deadline: '::text) || COALESCE(rd.deadline_date::text, 'unknown'::text)
            ELSE NULL::text
        END) AS notes,
    s.id AS task_id,
    s.template_id,
    s.category,
    s.actual_person,
    s.actual_date,
    s.confirmed_at,
    s.confirmed_by_person,
    rd.deadline_date AS rotation_deadline,
    'task'::text AS card_kind
   FROM rrm_operations.tasks s
     CROSS JOIN today
     LEFT JOIN rrm_operations.rotation_deadlines rd ON rd.id = s.template_id
UNION ALL
 SELECT 'template:'::text || t.id AS card_id,
    t.title,
    t.entity_code,
    NULL::date AS due_date,
    'configuration required'::text AS status,
    'attention'::text AS lane,
    'orange'::text AS color,
    t.standard_minutes AS planned_minutes,
    NULL::integer AS actual_minutes,
    t.primary_person AS assigned_person,
    'Inactive template: verify assignment, entity, duration and recurrence before activation'::text AS notes,
    NULL::bigint AS task_id,
    t.id AS template_id,
    t.category,
    NULL::text AS actual_person,
    NULL::date AS actual_date,
    NULL::timestamp with time zone AS confirmed_at,
    NULL::text AS confirmed_by_person,
    NULL::date AS rotation_deadline,
    'template'::text AS card_kind
   FROM rrm_operations.templates t
  WHERE NOT t.active AND NOT t.temporary
UNION ALL
 SELECT 'rotation:'::text || r.id AS card_id,
    r.title,
    r.entity_code,
    COALESCE(r.deadline_date, r.next_planned_date) AS due_date,
        CASE
            WHEN r.anchor_date IS NULL AND r.next_planned_date IS NULL THEN 'Rotation baseline unknown'::text
            WHEN r.anchor_date IS NULL AND r.next_planned_date < rrm_operations.today_et() THEN 'Planned date passed'::text
            WHEN r.anchor_date IS NULL THEN 'Planned'::text
            WHEN r.color = 'red'::text THEN 'Overdue'::text
            WHEN r.color = 'orange'::text THEN 'Due'::text
            WHEN r.color = 'yellow'::text THEN 'Upcoming'::text
            ELSE 'Scheduled'::text
        END AS status,
        CASE
            WHEN r.anchor_date IS NULL AND r.next_planned_date IS NOT NULL THEN
            CASE
                WHEN r.next_planned_date < rrm_operations.today_et() THEN 'attention'::text
                WHEN r.next_planned_date = rrm_operations.today_et() THEN 'review'::text
                ELSE 'scheduled'::text
            END
            WHEN r.color = ANY (ARRAY['red'::text, 'orange'::text]) THEN 'attention'::text
            WHEN r.color = 'yellow'::text THEN 'review'::text
            ELSE 'scheduled'::text
        END AS lane,
        CASE
            WHEN r.anchor_date IS NULL AND r.next_planned_date IS NOT NULL THEN
            CASE
                WHEN r.next_planned_date < rrm_operations.today_et() THEN 'orange'::text
                WHEN r.next_planned_date = rrm_operations.today_et() THEN 'yellow'::text
                ELSE 'blue'::text
            END
            ELSE r.color
        END AS color,
    NULL::integer AS planned_minutes,
    NULL::integer AS actual_minutes,
    r.primary_person AS assigned_person,
    concat('Rotation baseline: ', COALESCE(r.anchor_date::text, 'unknown'::text), '; planned date: ', COALESCE(r.next_planned_date::text, 'none'::text)) AS notes,
    NULL::bigint AS task_id,
    r.id AS template_id,
    'rotation'::text AS category,
    NULL::text AS actual_person,
    NULL::date AS actual_date,
    NULL::timestamp with time zone AS confirmed_at,
    NULL::text AS confirmed_by_person,
    r.deadline_date AS rotation_deadline,
    'rotation'::text AS card_kind
   FROM rrm_operations.rotation_deadlines r
  WHERE NOT (EXISTS ( SELECT 1
           FROM rrm_operations.tasks s
          WHERE s.template_id = r.id AND (s.status = ANY (ARRAY['scheduled'::text, 'exception'::text]))))
UNION ALL
 SELECT 'care-review:'::text || c.id AS card_id,
    c.title || ' — temporary care review'::text AS title,
    NULL::text AS entity_code,
    c.review_on AS due_date,
    'review required'::text AS status,
    'attention'::text AS lane,
    'orange'::text AS color,
    NULL::integer AS planned_minutes,
    NULL::integer AS actual_minutes,
    NULL::text AS assigned_person,
    'Temporary care item is due for review. Record a real end date or a new review date; nothing ends automatically.'::text AS notes,
    NULL::bigint AS task_id,
    c.id AS template_id,
    'temporary care'::text AS category,
    NULL::text AS actual_person,
    NULL::date AS actual_date,
    NULL::timestamp with time zone AS confirmed_at,
    NULL::text AS confirmed_by_person,
    NULL::date AS rotation_deadline,
    'care_review'::text AS card_kind
   FROM rrm_operations.temporary_care_review c
  WHERE c.review_status = 'review required'::text AND c.active
UNION ALL
 SELECT 'system:scheduler'::text AS card_id,
    'Daily task generation has not run today'::text AS title,
    NULL::text AS entity_code,
    rrm_operations.today_et() AS due_date,
    'needs attention'::text AS status,
    'attention'::text AS lane,
    'red'::text AS color,
    NULL::integer AS planned_minutes,
    NULL::integer AS actual_minutes,
    NULL::text AS assigned_person,
    'No tasks exist for today. The nightly job retries until 4 AM Eastern; after that someone must check the scheduler.'::text AS notes,
    NULL::bigint AS task_id,
    NULL::bigint AS template_id,
    'system'::text AS category,
    NULL::text AS actual_person,
    NULL::date AS actual_date,
    NULL::timestamp with time zone AS confirmed_at,
    NULL::text AS confirmed_by_person,
    NULL::date AS rotation_deadline,
    'system'::text AS card_kind
  WHERE EXTRACT(hour FROM (now() AT TIME ZONE 'America/New_York'::text)) >= 4::numeric AND (EXISTS ( SELECT 1
           FROM rrm_operations.templates t
          WHERE t.active AND t.recurrence = 'daily'::text)) AND NOT (EXISTS ( SELECT 1
           FROM rrm_operations.tasks s
          WHERE s.work_date = rrm_operations.today_et()))
UNION ALL
 SELECT 'reminder:'::text || r.id AS card_id,
    r.title,
    r.entity_code,
    r.due_date,
    'reminder'::text AS status,
    CASE WHEN r.due_date <= rrm_operations.today_et() THEN 'attention'::text ELSE 'scheduled'::text END AS lane,
    CASE WHEN r.due_date <= rrm_operations.today_et() THEN 'orange'::text ELSE 'blue'::text END AS color,
    NULL::integer AS planned_minutes,
    NULL::integer AS actual_minutes,
    NULL::text AS assigned_person,
    r.notes,
    NULL::bigint AS task_id,
    NULL::bigint AS template_id,
    'reminder'::text AS category,
    NULL::text AS actual_person,
    NULL::date AS actual_date,
    NULL::timestamp with time zone AS confirmed_at,
    NULL::text AS confirmed_by_person,
    NULL::date AS rotation_deadline,
    'reminder'::text AS card_kind
   FROM rrm_operations.owner_reminders r
  WHERE r.done_at IS NULL
UNION ALL
 SELECT 'records:review'::text AS card_id,
    'Organization records need your review ('::text || count(*) || ')'::text AS title,
    NULL::text AS entity_code,
    rrm_operations.today_et() AS due_date,
    'review required'::text AS status,
    'attention'::text AS lane,
    'orange'::text AS color,
    NULL::integer AS planned_minutes,
    NULL::integer AS actual_minutes,
    NULL::text AS assigned_person,
    'An agent flagged one or more documents for the owner (unsure where to file them, or they may hold sensitive numbers). Open the Records tab, choose Show: Needs your review.'::text AS notes,
    NULL::bigint AS task_id,
    NULL::bigint AS template_id,
    'records'::text AS category,
    NULL::text AS actual_person,
    NULL::date AS actual_date,
    NULL::timestamp with time zone AS confirmed_at,
    NULL::text AS confirmed_by_person,
    NULL::date AS rotation_deadline,
    'records'::text AS card_kind
   FROM rrm_operations.org_records o
  WHERE o.status = 'needs_owner'::text
 HAVING count(*) > 0;
revoke all on rrm_operations.kanban_board, rrm_operations.rotation_deadlines from public, anon, authenticated;

-- 4. Nightly close of normal days ---------------------------------------------------
create or replace function rrm_operations.close_normal_days()
returns integer language plpgsql set search_path = '' as $$
declare n integer;
begin
  update rrm_operations.tasks s set status = 'standard', closed_at = now(), closed_by = null
  from rrm_operations.templates t, rrm_operations.operating_hours h
  where t.id = s.template_id and t.recurrence = 'daily' and s.status = 'scheduled'
    and h.auto_close and s.work_date >= h.auto_from and s.work_date < rrm_operations.today_et();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function rrm_operations.close_normal_days() from public, anon, authenticated;
select cron.schedule('rrm_close_normal_days', '10 * * * *', $job$select rrm_operations.close_normal_days();$job$);

-- 5. Signed-in functions ---------------------------------------------------------------
create or replace function public.rrm_bo_confirm_task(p_task_id bigint, p_entries jsonb, p_entity_code text default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me text := rrm_operations.require_confirmer(); s rrm_operations.tasks; x jsonb;
begin
  select * into s from rrm_operations.tasks where id = p_task_id for update;
  if not found then raise exception 'Task not found'; end if;
  if s.status not in ('scheduled','exception','completed','standard') then raise exception 'This task is % and cannot take labor', s.status; end if;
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

create or replace function public.rrm_bo_mark_not_done(p_task_id bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me text := rrm_operations.require_confirmer();
begin
  if nullif(trim(p_reason), '') is null then raise exception 'Say why it was not done'; end if;
  update rrm_operations.tasks set status = 'not_done', closed_at = null, closed_by = null, actual_date = null,
    notes = concat_ws('; ', notes, 'Not done (' || me || ', ' || to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') || ' ET): ' || trim(p_reason))
    where id = p_task_id and status in ('scheduled','exception','standard');
  if not found then raise exception 'Only open or normal-operations tasks can be marked not done'; end if;
  return public.rrm_bo_task(p_task_id);
end $$;

create or replace function public.rrm_bo_bulk_normal(p_task_ids bigint[])
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer; want integer;
begin
  perform rrm_operations.require_confirmer();
  select count(distinct x) into want from unnest(p_task_ids) x;
  if want = 0 then raise exception 'Select at least one task'; end if;
  update rrm_operations.tasks s set status = 'standard', closed_at = now(), closed_by = (select auth.uid())
  from rrm_operations.templates t
  where s.id = any(p_task_ids) and t.id = s.template_id and t.recurrence = 'daily'
    and s.status in ('scheduled','exception') and s.work_date <= rrm_operations.today_et();
  get diagnostics n = row_count;
  if n <> want then
    raise exception 'Nothing was saved: % of the % selected tasks cannot be closed as normal (rotations, future tasks, or tasks someone already closed). Refresh and try again.', want - n, want;
  end if;
  return n;
end $$;

create or replace function public.rrm_bo_bulk_not_done(p_task_ids bigint[], p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare x bigint; n integer := 0;
begin
  perform rrm_operations.require_confirmer();
  for x in select distinct u from unnest(p_task_ids) u order by u loop
    perform public.rrm_bo_mark_not_done(x, p_reason); n := n + 1;
  end loop;
  if n = 0 then raise exception 'Select at least one task'; end if;
  return n;
end $$;

-- p_items: [{"task_id":1,"entries":[...same shape as rrm_bo_confirm_task...]}]. All or nothing.
create or replace function public.rrm_bo_bulk_confirm(p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare x jsonb; n integer := 0;
begin
  perform rrm_operations.require_confirmer();
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Select at least one task'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    perform public.rrm_bo_confirm_task((x ->> 'task_id')::bigint, x -> 'entries', null, null); n := n + 1;
  end loop;
  return n;
end $$;

-- A rotation moved on a known date, hours not recorded. The date drives the next deadline.
create or replace function public.rrm_bo_rotation_moved(p_task_id bigint, p_date date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me text := rrm_operations.require_confirmer(); s rrm_operations.tasks;
begin
  select k.* into s from rrm_operations.tasks k join rrm_operations.templates t on t.id = k.template_id
    where k.id = p_task_id and t.recurrence = 'window' for update of k;
  if not found then raise exception 'This is not a rotation'; end if;
  if s.status not in ('scheduled','exception') then raise exception 'This rotation is already closed'; end if;
  if p_date is null or p_date < s.work_date or p_date > rrm_operations.today_et() then
    raise exception 'The move date must be between % and today', s.work_date;
  end if;
  update rrm_operations.tasks set status = 'standard', actual_date = p_date, closed_at = now(), closed_by = (select auth.uid()),
    notes = concat_ws('; ', notes, 'Moved on ' || p_date || ' (reported by ' || me || '; hours not recorded)')
    where id = p_task_id;
  return public.rrm_bo_task(p_task_id);
end $$;

-- Work beyond the schedule: creates a one-off task and records its real times together.
create or replace function public.rrm_bo_extra_work(p_title text, p_category text, p_entries jsonb, p_entity_code text default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare tid bigint; d date;
begin
  perform rrm_operations.require_confirmer();
  if nullif(trim(p_title), '') is null then raise exception 'Say what the extra work was'; end if;
  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) = 0 then raise exception 'Add at least one person with a start and end time'; end if;
  select min(((e ->> 'started_at')::timestamptz at time zone 'America/New_York')::date) into d from jsonb_array_elements(p_entries) e;
  if d is null then raise exception 'Add a start time'; end if;
  insert into rrm_operations.tasks(work_date, title, category) values (d, left(trim(p_title), 200), coalesce(nullif(trim(p_category), ''), 'extra work'))
    returning id into tid;
  return public.rrm_bo_confirm_task(tid, p_entries, p_entity_code, p_notes);
end $$;

create or replace function public.rrm_bo_save_hours(p_opens time, p_closes time, p_auto_close boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Only the owner can change operating hours'; end if;
  if p_opens is null or p_closes is null or p_closes <= p_opens then raise exception 'Closing time must be after opening time'; end if;
  -- Turning automatic closing back on starts from today, so days in between still wait for a person.
  update rrm_operations.operating_hours set opens = p_opens, closes = p_closes,
    auto_from = case when p_auto_close and not auto_close then rrm_operations.today_et() else auto_from end,
    auto_close = coalesce(p_auto_close, false), updated_at = now();
end $$;

create or replace function public.rrm_bo_board(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f date := coalesce(p_from, rrm_operations.today_et() - 14); t date := coalesce(p_to, rrm_operations.today_et() + 14);
begin
  if rrm_operations.current_person() is null then raise exception 'This account is not linked to the back office'; end if;
  return jsonb_build_object(
    'today', rrm_operations.today_et(),
    'hours', (select jsonb_build_object('opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI'),
       'auto_close', h.auto_close, 'auto_from', h.auto_from) from rrm_operations.operating_hours h),
    'routine_templates', coalesce((select jsonb_agg(x.id) from rrm_operations.templates x where x.recurrence = 'daily'), '[]'::jsonb),
    'cards', coalesce((select jsonb_agg(to_jsonb(k) order by k.due_date nulls first, k.title)
       from rrm_operations.kanban_board k
       where k.card_kind <> 'task' or k.due_date between f and t
          or (k.status in ('scheduled','exception') and k.due_date < f)), '[]'::jsonb),
    'people', (select jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name) order by p.name) from rrm_operations.people p where p.active),
    'entities', (select jsonb_agg(jsonb_build_object('code', e.code, 'name', e.name) order by e.code) from rrm_operations.entities e));
end $$;

create or replace function public.rrm_bo_monthly_report(p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m date := date_trunc('month', p_month)::date; n date := (date_trunc('month', p_month) + interval '1 month')::date;
begin
  if rrm_operations.current_person() is null then raise exception 'This account is not linked to the back office'; end if;
  return jsonb_build_object(
    'month', m,
    'summary', coalesce((select jsonb_agg(to_jsonb(a) order by a.entity_code nulls last, a.actual_person, a.category)
       from rrm_operations.monthly_activity a where a.month = m), '[]'::jsonb),
    'tasks', (select jsonb_build_object(
        'scheduled_total', count(*),
        'completed', count(*) filter (where s.status = 'completed'),
        'not_done', count(*) filter (where s.status = 'not_done'),
        'normal_total', count(*) filter (where s.status = 'standard'),
        'normal_automatic', count(*) filter (where s.status = 'standard' and s.closed_by is null),
        'normal_planned_minutes', coalesce(sum(s.planned_minutes) filter (where s.status = 'standard'), 0),
        'open', count(*) filter (where s.status in ('scheduled','exception')),
        'cancelled', count(*) filter (where s.status = 'cancelled'),
        'planned_minutes_all_tasks', coalesce(sum(s.planned_minutes), 0),
        'unattributed_completed', count(*) filter (where s.status = 'completed' and s.entity_code is null))
      from rrm_operations.tasks s where s.work_date >= m and s.work_date < n),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'entry_id', e.id, 'task_id', s.id, 'task', s.title, 'category', s.category, 'entity', s.entity_code,
        'scheduled_date', s.work_date, 'person', e.person_code,
        'started_et', to_char(e.started_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI'),
        'ended_et', to_char(e.ended_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI'),
        'minutes', e.minutes, 'extra_minutes', rrm_operations.extra_minutes(e.started_at, e.ended_at), 'status', e.status, 'confirmed_by', e.confirmed_by_person,
        'recorded_et', to_char(e.recorded_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI'),
        'recorded_late', e.recorded_at > e.ended_at + interval '48 hours',
        'times_prefilled_unchanged', e.times_prefilled_unchanged,
        'void_reason', e.void_reason) order by e.started_at)
      from rrm_operations.labor_entries e join rrm_operations.tasks s on s.id = e.task_id
      where e.started_at >= (m::timestamp at time zone 'America/New_York') and e.started_at < (n::timestamp at time zone 'America/New_York')), '[]'::jsonb),
    'audit', (select to_jsonb(v) from rrm_operations.verify_audit_chain() v));
end $$;

revoke all on function public.rrm_bo_bulk_normal(bigint[]), public.rrm_bo_bulk_not_done(bigint[], text), public.rrm_bo_bulk_confirm(jsonb),
  public.rrm_bo_rotation_moved(bigint, date), public.rrm_bo_extra_work(text, text, jsonb, text, text), public.rrm_bo_save_hours(time, time, boolean) from public, anon;
grant execute on function public.rrm_bo_bulk_normal(bigint[]), public.rrm_bo_bulk_not_done(bigint[], text), public.rrm_bo_bulk_confirm(jsonb),
  public.rrm_bo_rotation_moved(bigint, date), public.rrm_bo_extra_work(text, text, jsonb, text, text), public.rrm_bo_save_hours(time, time, boolean) to authenticated;
