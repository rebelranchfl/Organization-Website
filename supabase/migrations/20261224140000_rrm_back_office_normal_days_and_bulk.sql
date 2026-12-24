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
--
-- Owner decisions 2026-12-24 (second instruction, same day):
--   * BUILD MODE is on until the owner turns it off in Settings. While on, the 7-day limits do not
--     apply, so older hours, tasks and dates can be entered and corrected. Late entries are still
--     stamped with the real time they were recorded, and every change stays in the audit history.
--   * Animal care is on site 24 hours; animal security (cameras and people on site) is 24/7. Both are
--     logged automatically each day as standing coverage. Coverage is NOT labor: it names no person
--     and never adds to labor hours. It is the owner's standing statement, not camera evidence.
--   * Admin and specialty services (computer, accounting, HR and similar) run 9 AM to 5 PM, 7 days.
--   * Entries, tasks and chores are editable. Correcting an entry voids the old one and adds the new one.
-- Unchanged: no future hours, overlap check, audit chain.

-- 1. Build mode, service hours and coverage -----------------------------------------
create table if not exists rrm_operations.system_mode (
  id boolean primary key default true check (id),
  build_mode boolean not null default true,
  auto_close boolean not null default true,
  auto_from date not null,
  updated_at timestamptz not null default now()
);
create table if not exists rrm_operations.service_hours (
  area text primary key,
  name text not null,
  opens time not null default '06:00',
  closes time not null default '18:00',
  all_day boolean not null default false,
  takes_tasks boolean not null default false,
  auto_log boolean not null default false,
  auto_from date not null default (now() at time zone 'America/New_York')::date,
  statement text,
  sort integer not null default 0,
  updated_at timestamptz not null default now(),
  check (all_day or closes > opens)
);
do $$
declare t text;
begin
  foreach t in array array['system_mode','service_hours'] loop
    execute format('alter table rrm_operations.%I enable row level security', t);
    execute format('revoke all on rrm_operations.%I from public, anon, authenticated', t);
    execute format('drop trigger if exists audit_change on rrm_operations.%I', t);
    execute format('create trigger audit_change after insert or update or delete on rrm_operations.%I for each row execute function rrm_operations.audit_change()', t);
  end loop;
end $$;
-- Build mode: automatic closing covers the whole open backlog.
insert into rrm_operations.system_mode(auto_from)
  select coalesce(min(work_date), (now() at time zone 'America/New_York')::date) from rrm_operations.tasks where status = 'scheduled'
  on conflict do nothing;
insert into rrm_operations.service_hours(area, name, opens, closes, all_day, takes_tasks, auto_log, statement, sort) values
  ('operations', 'Ranch operations', '06:00', '18:00', false, true, false, null, 1),
  ('admin', 'Admin and specialty services', '09:00', '17:00', false, true, false, 'Computer, accounting, HR and similar work', 2),
  ('animal_care', 'Animal care on site', '00:00', '00:00', true, false, true, 'Animal care available on site 24 hours', 3),
  ('security', 'Animal security on site', '00:00', '00:00', true, false, true, 'Cameras and people on site 24/7', 4)
  on conflict do nothing;

create or replace function rrm_operations.build_mode()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select m.build_mode from rrm_operations.system_mode m), false)
$$;
revoke all on function rrm_operations.build_mode() from public, anon, authenticated;

alter table rrm_operations.templates
  add column if not exists area text not null default 'operations' references rrm_operations.service_hours(area),
  add column if not exists retired boolean not null default false;
alter table rrm_operations.tasks
  add column if not exists area text not null default 'operations' references rrm_operations.service_hours(area);

-- Coverage: one row per service area per day, written automatically once the day is over.
alter table rrm_operations.coverage
  add column if not exists area text references rrm_operations.service_hours(area),
  add column if not exists log_date date,
  add column if not exists source text check (source in ('automatic','person')),
  add column if not exists gap_minutes integer not null default 0 check (gap_minutes >= 0),
  add column if not exists logged_at timestamptz not null default now();
alter table rrm_operations.coverage drop constraint if exists coverage_kind_check;
alter table rrm_operations.coverage add constraint coverage_kind_check check (kind in ('planned','confirmed','standby','standing'));
create unique index if not exists coverage_area_day_key on rrm_operations.coverage(area, log_date);

create or replace function rrm_operations.log_coverage()
returns integer language plpgsql set search_path = '' as $$
declare n integer;
begin
  insert into rrm_operations.coverage(area, log_date, start_at, end_at, kind, source, notes)
  select h.area, g.d::date,
    (g.d::date + case when h.all_day then time '00:00' else h.opens end) at time zone 'America/New_York',
    case when h.all_day then ((g.d::date + 1)::timestamp) at time zone 'America/New_York' else (g.d::date + h.closes) at time zone 'America/New_York' end,
    'standing', 'automatic', h.statement
  from rrm_operations.service_hours h
  cross join lateral generate_series(h.auto_from::timestamp, (rrm_operations.today_et() - 1)::timestamp, interval '1 day') g(d)
  where h.auto_log
  on conflict (area, log_date) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function rrm_operations.log_coverage() from public, anon, authenticated;

-- Minutes of a time entry that fall outside the hours of its service area.
create or replace function rrm_operations.extra_minutes(p_start timestamptz, p_end timestamptz, p_area text)
returns integer language sql stable set search_path = '' as $$
  select case when h.all_day then 0 else (round(extract(epoch from (p_end - p_start)) / 60) - coalesce((
    select sum(round(greatest(0, extract(epoch from (
        least(p_end, (g.d::date + h.closes) at time zone 'America/New_York')
        - greatest(p_start, (g.d::date + h.opens) at time zone 'America/New_York')))) / 60))
    from generate_series((p_start at time zone 'America/New_York')::date::timestamp,
                         (p_end at time zone 'America/New_York')::date::timestamp, interval '1 day') g(d)), 0))::integer end
  from rrm_operations.service_hours h where h.area = p_area
$$;
revoke all on function rrm_operations.extra_minutes(timestamptz, timestamptz, text) from public, anon, authenticated;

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

-- The 7-day limits now follow build mode (checked in the triggers, not a fixed table rule).
alter table rrm_operations.labor_entries drop constraint if exists labor_recent_only;
create or replace function rrm_operations.labor_entry_guard()
returns trigger language plpgsql set search_path = '' as $$
declare clash record;
begin
  if TG_OP = 'DELETE' then
    raise exception 'Labor entries cannot be deleted; void them with a reason instead';
  end if;
  if TG_OP = 'UPDATE' then
    if OLD.status = 'voided' then raise exception 'A voided labor entry cannot be changed'; end if;
    if NEW.status <> 'voided'
       or (NEW.task_id, NEW.person_code, NEW.started_at, NEW.ended_at, NEW.confirmed_by, NEW.confirmed_by_person, NEW.recorded_at, NEW.times_prefilled_unchanged, NEW.notes)
          is distinct from (OLD.task_id, OLD.person_code, OLD.started_at, OLD.ended_at, OLD.confirmed_by, OLD.confirmed_by_person, OLD.recorded_at, OLD.times_prefilled_unchanged, OLD.notes)
    then raise exception 'Labor entries are append-only; the only allowed change is voiding'; end if;
    return NEW;
  end if;
  NEW.recorded_at := now();
  if NEW.started_at < now() - interval '7 days' and not rrm_operations.build_mode() then
    raise exception 'Hours more than 7 days old can only be recorded while build mode is on';
  end if;
  perform pg_advisory_xact_lock(hashtext('rrm_labor:' || NEW.person_code));
  select e.id, e.task_id, e.started_at, e.ended_at into clash
  from rrm_operations.labor_entries e
  where e.person_code = NEW.person_code and e.status = 'confirmed'
    and tstzrange(e.started_at, e.ended_at, '[)') && tstzrange(NEW.started_at, NEW.ended_at, '[)')
  limit 1;
  if found then
    raise exception 'Overlap: % already has time recorded from % to % (task %). One person cannot be recorded on two things at once.',
      NEW.person_code,
      to_char(clash.started_at at time zone 'America/New_York', 'Mon DD HH12:MI AM'),
      to_char(clash.ended_at at time zone 'America/New_York', 'HH12:MI AM'),
      clash.task_id
      using errcode = 'P0001', hint = 'overlap';
  end if;
  return NEW;
end $$;

create or replace function rrm_operations.task_guard()
returns trigger language plpgsql set search_path = '' as $$
declare tot integer; n integer; first_day date; top_person text;
begin
  if TG_OP = 'DELETE' then
    if OLD.status <> 'scheduled' then
      raise exception 'Only scheduled tasks can be deleted; % tasks are kept as history', OLD.status;
    end if;
    return OLD;
  end if;
  if TG_OP = 'INSERT' then
    if (NEW.work_date < rrm_operations.today_et() - 7 and not rrm_operations.build_mode()) or NEW.work_date > rrm_operations.today_et() + 90 then
      raise exception 'New tasks must be dated within the last 7 days or the next 90 days';
    end if;
    if NEW.status <> 'scheduled' or NEW.actual_person is not null or NEW.actual_minutes is not null
       or NEW.confirmed_at is not null or NEW.actual_date is not null then
      raise exception 'New tasks must start as scheduled with no actual labor; completion only comes from confirmed labor entries';
    end if;
    return NEW;
  end if;
  if OLD.status not in ('scheduled','exception') and (NEW.work_date, NEW.template_id) is distinct from (OLD.work_date, OLD.template_id) then
    raise exception 'The date of a task that is no longer scheduled cannot be changed';
  end if;
  select coalesce(sum(e.minutes), 0), count(*), min((e.started_at at time zone 'America/New_York')::date)
    into tot, n, first_day
    from rrm_operations.labor_entries e where e.task_id = NEW.id and e.status = 'confirmed';
  select e.person_code into top_person from rrm_operations.labor_entries e
    where e.task_id = NEW.id and e.status = 'confirmed'
    group by e.person_code order by sum(e.minutes) desc, min(e.started_at) limit 1;
  if NEW.status = 'completed' and (n = 0 or NEW.actual_minutes is distinct from tot
       or NEW.actual_person is distinct from top_person
       or NEW.actual_date is distinct from first_day or NEW.confirmed_at is null) then
    raise exception 'A task can only be completed through confirmed labor entries with start and end times';
  end if;
  if NEW.status <> 'completed' and n > 0 then
    raise exception 'This task has confirmed labor; void those entries with a reason before changing its status';
  end if;
  return NEW;
end $$;

create or replace function public.rrm_bo_review_temporary_care(p_template_id bigint, p_next_review date default null,
  p_end_date date default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me text := rrm_operations.require_confirmer();
begin
  if not exists (select 1 from rrm_operations.templates where id = p_template_id and temporary and active) then
    raise exception 'Not an active temporary care item';
  end if;
  if p_end_date is not null then
    if nullif(trim(p_reason), '') is null then raise exception 'Say why the temporary care is ending'; end if;
    if p_end_date < rrm_operations.today_et() - 7 and not rrm_operations.build_mode() then raise exception 'End date is more than 7 days ago; record older history with evidence instead'; end if;
    update rrm_operations.templates set expires_on = p_end_date,
      end_reason = trim(p_reason) || ' (recorded by ' || me || ' ' || to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD') || ')'
      where id = p_template_id;
  elsif p_next_review is not null then
    if p_next_review <= rrm_operations.today_et() then raise exception 'Next review must be after today'; end if;
    update rrm_operations.templates set review_on = p_next_review where id = p_template_id;
  else
    raise exception 'Give a next review date or an end date';
  end if;
  return (select to_jsonb(c) from rrm_operations.temporary_care_review c where c.id = p_template_id);
end $$;

-- 3. Rotation dates count whether the move was recorded with hours or by date only --
create or replace function rrm_operations.generate_tasks(p_date date)
returns integer language plpgsql set search_path = '' as $$
declare n integer;
begin
  insert into rrm_operations.tasks(template_id, entity_code, work_date, title, category, assigned_person, planned_minutes, area)
  select t.id, t.entity_code, p_date, t.title, t.category, t.primary_person, t.standard_minutes, t.area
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
  WHERE NOT t.active AND NOT t.temporary AND NOT t.retired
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
  from rrm_operations.templates t, rrm_operations.system_mode h
  where t.id = s.template_id and t.recurrence = 'daily' and s.status = 'scheduled'
    and h.auto_close and s.work_date >= h.auto_from and s.work_date < rrm_operations.today_et();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function rrm_operations.close_normal_days() from public, anon, authenticated;
select cron.schedule('rrm_close_normal_days', '10 * * * *', $job$select rrm_operations.close_normal_days(), rrm_operations.log_coverage();$job$);
select rrm_operations.close_normal_days(), rrm_operations.log_coverage();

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
    if (((x ->> 'started_at')::timestamptz) at time zone 'America/New_York')::date < s.work_date and not rrm_operations.build_mode() then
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
  if p_date is null or p_date > rrm_operations.today_et() or (p_date < s.work_date and not rrm_operations.build_mode()) then
    raise exception 'The move date cannot be in the future or before the planned date (%)', s.work_date;
  end if;
  update rrm_operations.tasks set status = 'standard', actual_date = p_date, closed_at = now(), closed_by = (select auth.uid()),
    notes = concat_ws('; ', notes, 'Moved on ' || p_date || ' (reported by ' || me || '; hours not recorded)')
    where id = p_task_id;
  return public.rrm_bo_task(p_task_id);
end $$;

-- Work beyond the schedule: creates a one-off task and records its real times together.
create or replace function public.rrm_bo_extra_work(p_title text, p_category text, p_entries jsonb, p_entity_code text default null, p_notes text default null, p_area text default 'operations')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare tid bigint; d date;
begin
  perform rrm_operations.require_confirmer();
  if nullif(trim(p_title), '') is null then raise exception 'Say what the extra work was'; end if;
  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) = 0 then raise exception 'Add at least one person with a start and end time'; end if;
  select min(((e ->> 'started_at')::timestamptz at time zone 'America/New_York')::date) into d from jsonb_array_elements(p_entries) e;
  if d is null then raise exception 'Add a start time'; end if;
  insert into rrm_operations.tasks(work_date, title, category, area) values (d, left(trim(p_title), 200), coalesce(nullif(trim(p_category), ''), 'extra work'), coalesce(p_area, 'operations'))
    returning id into tid;
  return public.rrm_bo_confirm_task(tid, p_entries, p_entity_code, p_notes);
end $$;

-- Corrections. The old entry is voided and kept; the corrected one replaces it in the totals.
create or replace function public.rrm_bo_edit_entry(p_entry_id bigint, p_person text, p_started_at timestamptz, p_ended_at timestamptz, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me text := rrm_operations.require_confirmer(); e rrm_operations.labor_entries;
begin
  update rrm_operations.labor_entries set status = 'voided', voided_at = now(), voided_by = (select auth.uid()), voided_by_person = me,
    void_reason = coalesce(nullif(trim(p_reason), ''), 'Corrected')
    where id = p_entry_id and status = 'confirmed' returning * into e;
  if e.id is null then raise exception 'Entry not found or already voided'; end if;
  insert into rrm_operations.labor_entries(task_id, person_code, started_at, ended_at, confirmed_by, confirmed_by_person, notes)
    values (e.task_id, p_person, p_started_at, p_ended_at, (select auth.uid()), me, e.notes);
  perform rrm_operations.recompute_task(e.task_id);
  return public.rrm_bo_task(e.task_id);
end $$;

-- Reopen a closed task. It waits for a person and is not closed again automatically.
create or replace function public.rrm_bo_reopen(p_task_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me text := rrm_operations.require_confirmer();
begin
  update rrm_operations.labor_entries set status = 'voided', voided_at = now(), voided_by = (select auth.uid()), voided_by_person = me,
    void_reason = 'Task reopened' where task_id = p_task_id and status = 'confirmed';
  update rrm_operations.tasks set status = 'exception', actual_person = null, actual_minutes = null, actual_date = null,
    confirmed_at = null, confirmed_by = null, confirmed_by_person = null, closed_at = null, closed_by = null,
    notes = concat_ws('; ', notes, 'Reopened (' || me || ', ' || to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') || ' ET)')
    where id = p_task_id and status in ('completed','standard','not_done','cancelled');
  if not found then raise exception 'This task is already open'; end if;
  return public.rrm_bo_task(p_task_id);
end $$;

create or replace function public.rrm_bo_task_edit(p_task_id bigint, p_title text, p_category text, p_area text, p_work_date date, p_planned integer, p_entity_code text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Only the owner can edit tasks'; end if;
  if nullif(trim(p_title), '') is null or nullif(trim(p_category), '') is null or p_work_date is null then raise exception 'Name, category and date are required'; end if;
  update rrm_operations.tasks set title = left(trim(p_title), 200), category = trim(p_category), area = p_area, work_date = p_work_date,
    planned_minutes = p_planned, entity_code = nullif(p_entity_code, '') where id = p_task_id;
  if not found then raise exception 'Task not found'; end if;
  return public.rrm_bo_task(p_task_id);
exception when unique_violation then raise exception 'That chore already has a task on that date';
end $$;

-- The chore list that creates daily tasks and rotations.
create or replace function public.rrm_bo_chores()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Only the owner can edit chores'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'category', t.category, 'area', t.area, 'minutes', t.standard_minutes,
    'weekdays', t.weekdays, 'active', t.active, 'recurrence', t.recurrence, 'min_days', t.min_days, 'max_days', t.max_days) order by t.active desc, t.recurrence, t.title)
    from rrm_operations.templates t where t.recurrence in ('daily','window')), '[]'::jsonb);
end $$;

create or replace function public.rrm_bo_chore_save(p_id bigint, p_title text, p_category text, p_area text, p_minutes integer, p_weekdays integer[],
  p_active boolean, p_recurrence text, p_min_days integer default null, p_max_days integer default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare i bigint; d date := rrm_operations.today_et();
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Only the owner can edit chores'; end if;
  if nullif(trim(p_title), '') is null or nullif(trim(p_category), '') is null then raise exception 'Name and category are required'; end if;
  if p_recurrence is null or p_recurrence not in ('daily','window') then raise exception 'Choose daily or rotation'; end if;
  if p_recurrence = 'daily' and (coalesce(cardinality(p_weekdays), 0) = 0 or not p_weekdays <@ array[0,1,2,3,4,5,6]) then raise exception 'Choose at least one day'; end if;
  if p_recurrence = 'window' and (p_min_days is null or p_max_days is null or p_min_days < 1 or p_max_days < p_min_days) then
    raise exception 'A rotation needs the fewest and most days between moves'; end if;
  if p_id is null then
    insert into rrm_operations.templates(title, category, area, standard_minutes, weekdays, active, retired, recurrence, min_days, max_days, next_planned_date)
      values (trim(p_title), trim(p_category), p_area, p_minutes, case when p_recurrence = 'daily' then p_weekdays else array[0,1,2,3,4,5,6] end,
        p_active, not p_active, p_recurrence, p_min_days, p_max_days, case when p_recurrence = 'window' then d end) returning id into i;
  else
    update rrm_operations.templates set title = trim(p_title), category = trim(p_category), area = p_area, standard_minutes = p_minutes,
      weekdays = case when recurrence = 'daily' then p_weekdays else weekdays end, active = p_active, retired = not p_active,
      min_days = case when recurrence = 'window' then p_min_days else min_days end, max_days = case when recurrence = 'window' then p_max_days else max_days end
      where id = p_id and recurrence = p_recurrence returning id into i;
    if i is null then raise exception 'Chore not found'; end if;
  end if;
  -- Open tasks from today forward follow the change; earlier days keep what they said.
  update rrm_operations.tasks set title = trim(p_title), category = trim(p_category), area = p_area, planned_minutes = p_minutes,
    status = case when p_active then status else 'cancelled' end
    where template_id = i and status = 'scheduled' and (work_date >= d or p_recurrence = 'window');
  if p_active then perform rrm_operations.generate_tasks(d); end if;
  return i;
end $$;

create or replace function public.rrm_bo_save_system(p_build_mode boolean, p_auto_close boolean, p_auto_from date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Only the owner can change system settings'; end if;
  if p_build_mode is null or p_auto_close is null or p_auto_from is null then raise exception 'Fill in every setting'; end if;
  update rrm_operations.system_mode set build_mode = p_build_mode, auto_close = p_auto_close, auto_from = p_auto_from, updated_at = now();
  perform rrm_operations.close_normal_days();
end $$;

create or replace function public.rrm_bo_save_area(p_area text, p_name text, p_opens time, p_closes time, p_all_day boolean, p_auto_log boolean, p_auto_from date, p_statement text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Only the owner can change hours'; end if;
  if nullif(trim(p_name), '') is null then raise exception 'Name is required'; end if;
  if not p_all_day and (p_opens is null or p_closes is null or p_closes <= p_opens) then raise exception 'Closing time must be after opening time'; end if;
  update rrm_operations.service_hours set name = trim(p_name), opens = coalesce(p_opens, opens), closes = coalesce(p_closes, closes), all_day = p_all_day,
    auto_log = p_auto_log, auto_from = coalesce(p_auto_from, auto_from), statement = nullif(trim(p_statement), ''), updated_at = now() where area = p_area;
  if not found then raise exception 'Service area not found'; end if;
  perform rrm_operations.log_coverage();
end $$;

create or replace function public.rrm_bo_coverage_edit(p_id bigint, p_gap_minutes integer, p_notes text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform rrm_operations.require_confirmer();
  if p_gap_minutes is null or p_gap_minutes < 0 then raise exception 'Enter the minutes without coverage, or 0'; end if;
  if p_gap_minutes > 0 and nullif(trim(p_notes), '') is null then raise exception 'Say what happened'; end if;
  update rrm_operations.coverage set gap_minutes = p_gap_minutes, notes = nullif(trim(p_notes), ''), source = 'person'
    where id = p_id and area is not null and p_gap_minutes <= extract(epoch from (end_at - start_at)) / 60;
  if not found then raise exception 'The gap is longer than that day''s coverage, or the record was not found'; end if;
end $$;

create or replace function public.rrm_bo_board(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f date := coalesce(p_from, rrm_operations.today_et() - 14); t date := coalesce(p_to, rrm_operations.today_et() + 14);
begin
  if rrm_operations.current_person() is null then raise exception 'This account is not linked to the back office'; end if;
  return jsonb_build_object(
    'today', rrm_operations.today_et(),
    'mode', (select jsonb_build_object('build_mode', m.build_mode, 'auto_close', m.auto_close, 'auto_from', m.auto_from) from rrm_operations.system_mode m),
    'areas', (select jsonb_agg(jsonb_build_object('area', h.area, 'name', h.name, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI'),
       'all_day', h.all_day, 'takes_tasks', h.takes_tasks, 'auto_log', h.auto_log, 'auto_from', h.auto_from, 'statement', h.statement) order by h.sort) from rrm_operations.service_hours h),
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
        'minutes', e.minutes, 'extra_minutes', rrm_operations.extra_minutes(e.started_at, e.ended_at, s.area), 'area', (select h.name from rrm_operations.service_hours h where h.area = s.area), 'status', e.status, 'confirmed_by', e.confirmed_by_person,
        'recorded_et', to_char(e.recorded_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI'),
        'recorded_late', e.recorded_at > e.ended_at + interval '48 hours',
        'times_prefilled_unchanged', e.times_prefilled_unchanged,
        'void_reason', e.void_reason) order by e.started_at)
      from rrm_operations.labor_entries e join rrm_operations.tasks s on s.id = e.task_id
      where e.started_at >= (m::timestamp at time zone 'America/New_York') and e.started_at < (n::timestamp at time zone 'America/New_York')), '[]'::jsonb),
    'coverage', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'area', c.area, 'name', h.name, 'date', c.log_date,
        'minutes', round(extract(epoch from (c.end_at - c.start_at)) / 60)::integer, 'gap_minutes', c.gap_minutes, 'source', c.source, 'notes', c.notes) order by h.sort, c.log_date)
      from rrm_operations.coverage c join rrm_operations.service_hours h on h.area = c.area where c.log_date >= m and c.log_date < n), '[]'::jsonb),
    'audit', (select to_jsonb(v) from rrm_operations.verify_audit_chain() v));
end $$;

revoke all on function public.rrm_bo_bulk_normal(bigint[]), public.rrm_bo_bulk_not_done(bigint[], text), public.rrm_bo_bulk_confirm(jsonb),
  public.rrm_bo_rotation_moved(bigint, date), public.rrm_bo_extra_work(text, text, jsonb, text, text, text),
  public.rrm_bo_edit_entry(bigint, text, timestamptz, timestamptz, text), public.rrm_bo_reopen(bigint),
  public.rrm_bo_task_edit(bigint, text, text, text, date, integer, text), public.rrm_bo_chores(),
  public.rrm_bo_chore_save(bigint, text, text, text, integer, integer[], boolean, text, integer, integer),
  public.rrm_bo_save_system(boolean, boolean, date), public.rrm_bo_save_area(text, text, time, time, boolean, boolean, date, text),
  public.rrm_bo_coverage_edit(bigint, integer, text) from public, anon;
grant execute on function public.rrm_bo_bulk_normal(bigint[]), public.rrm_bo_bulk_not_done(bigint[], text), public.rrm_bo_bulk_confirm(jsonb),
  public.rrm_bo_rotation_moved(bigint, date), public.rrm_bo_extra_work(text, text, jsonb, text, text, text),
  public.rrm_bo_edit_entry(bigint, text, timestamptz, timestamptz, text), public.rrm_bo_reopen(bigint),
  public.rrm_bo_task_edit(bigint, text, text, text, date, integer, text), public.rrm_bo_chores(),
  public.rrm_bo_chore_save(bigint, text, text, text, integer, integer[], boolean, text, integer, integer),
  public.rrm_bo_save_system(boolean, boolean, date), public.rrm_bo_save_area(text, text, time, time, boolean, boolean, date, text),
  public.rrm_bo_coverage_edit(bigint, integer, text) to authenticated;
