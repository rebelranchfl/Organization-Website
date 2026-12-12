-- RRM Back Office: identity-bound labor confirmations, overlap detection,
-- tamper-evident audit chain, work_date baseline fix, rotation card de-duplication,
-- monthly labor reporting and signed-in RPCs for back-office.html.
-- Register items: RR-06, RR-07, RR-08, RR-23.
-- AI-Agent: Claude (claude-opus-5-5) · Session: RRM Back Office — Build back office Kanban and confirmations (2026-12-12)
--
-- Owner rules enforced here:
--   * Planned minutes never become actual labor: actual minutes come only from
--     start/end times a signed-in, linked confirmer submits.
--   * No backdating: recorded_at is the server clock; entries may cover work
--     from the last 7 days only, never the future.
--   * Only linked people with can_confirm (the owner and Amber) can confirm.
--   * Audit history cannot be updated, deleted or truncated and is hash-chained.

-- ---------------------------------------------------------------------------
-- 1. Account links: which signed-in account is which person
-- ---------------------------------------------------------------------------
create table if not exists rrm_operations.person_accounts (
  person_code text primary key references rrm_operations.people(code),
  user_id uuid not null unique references auth.users(id),
  can_confirm boolean not null default true,
  linked_at timestamptz not null default now(),
  linked_by uuid,
  notes text
);
alter table rrm_operations.person_accounts enable row level security;

-- The single site administrator account is the owner. Linked to Brooklyn
-- (owner-operator). Owner can relink from the Settings tab if this is wrong.
insert into rrm_operations.person_accounts (person_code, user_id, notes)
select 'brooklyn', r.user_id, 'Linked at build time from the single site administrator account (owner). Confirm or relink in Settings.'
from public.user_roles r
where r.role = 'admin'
  and (select count(*) from public.user_roles where role = 'admin') = 1
on conflict do nothing;

create or replace function rrm_operations.current_person()
returns text language sql stable security definer set search_path = '' as $$
  select pa.person_code from rrm_operations.person_accounts pa
  join rrm_operations.people p on p.code = pa.person_code and p.active
  where pa.user_id = (select auth.uid())
$$;

create or replace function rrm_operations.current_can_confirm()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select pa.can_confirm from rrm_operations.person_accounts pa
    join rrm_operations.people p on p.code = pa.person_code and p.active
    where pa.user_id = (select auth.uid())), false)
$$;

create or replace function rrm_operations.today_et()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'America/New_York')::date
$$;

-- ---------------------------------------------------------------------------
-- 2. Tasks: actual work date (fixes the work_date baseline flaw) + not_done
-- ---------------------------------------------------------------------------
alter table rrm_operations.tasks
  add column if not exists actual_date date,
  add column if not exists confirmed_by uuid,
  add column if not exists confirmed_by_person text references rrm_operations.people(code);

alter table rrm_operations.tasks drop constraint if exists tasks_status_check;
alter table rrm_operations.tasks add constraint tasks_status_check
  check (status = any (array['scheduled','completed','cancelled','exception','not_done']));

-- Completed tasks must carry the date the work actually happened.
alter table rrm_operations.tasks drop constraint if exists tasks_completed_actual_date;
alter table rrm_operations.tasks add constraint tasks_completed_actual_date
  check (status <> 'completed' or actual_date is not null) not valid;

-- ---------------------------------------------------------------------------
-- 3. Labor entries: one row per contributor per task, with start and end
-- ---------------------------------------------------------------------------
create table if not exists rrm_operations.labor_entries (
  id bigint generated always as identity primary key,
  task_id bigint not null references rrm_operations.tasks(id),
  person_code text not null references rrm_operations.people(code),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  minutes integer generated always as (round(extract(epoch from (ended_at - started_at)) / 60)::integer) stored,
  times_prefilled_unchanged boolean not null default false,
  status text not null default 'confirmed' check (status in ('confirmed','voided')),
  confirmed_by uuid not null,
  confirmed_by_person text not null references rrm_operations.people(code),
  recorded_at timestamptz not null default now(),
  notes text,
  voided_at timestamptz,
  voided_by uuid,
  voided_by_person text references rrm_operations.people(code),
  void_reason text,
  constraint labor_min_length check (ended_at >= started_at + interval '1 minute'),
  constraint labor_max_length check (ended_at - started_at <= interval '16 hours'),
  constraint labor_not_future check (ended_at <= recorded_at + interval '5 minutes'),
  constraint labor_recent_only check (started_at >= recorded_at - interval '7 days'),
  constraint labor_void_complete check (status <> 'voided' or (voided_at is not null and voided_by is not null and void_reason is not null))
);
create index if not exists labor_entries_task_idx on rrm_operations.labor_entries(task_id);
create index if not exists labor_entries_person_time_idx on rrm_operations.labor_entries(person_code, started_at);
alter table rrm_operations.labor_entries enable row level security;

-- Overlap detection: one person cannot be recorded on two things at once.
-- Entries are append-only; the only permitted change is voiding.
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

drop trigger if exists labor_entry_guard on rrm_operations.labor_entries;
create trigger labor_entry_guard before insert or update or delete on rrm_operations.labor_entries
  for each row execute function rrm_operations.labor_entry_guard();

-- ---------------------------------------------------------------------------
-- 4. Tamper-evident audit history
-- ---------------------------------------------------------------------------
alter table rrm_operations.audit_events
  add column if not exists actor_user uuid,
  add column if not exists actor_person text,
  add column if not exists chain_seq bigint,
  add column if not exists prev_hash text,
  add column if not exists row_hash text;

create sequence if not exists rrm_operations.audit_chain_seq;

create or replace function rrm_operations.audit_row_hash(
  p_prev text, p_seq bigint, p_id bigint, p_table text, p_op text,
  p_old jsonb, p_new jsonb, p_at timestamptz, p_actor text, p_actor_user uuid)
returns text language sql immutable set search_path = '' as $$
  select encode(extensions.digest(concat_ws('|',
    coalesce(p_prev,'GENESIS'), p_seq::text, p_id::text, p_table, p_op,
    coalesce(p_old::text,'null'), coalesce(p_new::text,'null'),
    extract(epoch from p_at)::text, coalesce(p_actor,''), coalesce(p_actor_user::text,'')), 'sha256'), 'hex')
$$;

-- Backfill the chain over existing history, oldest first (one-time, before lock-down).
do $$
declare r record; prev text := null; s bigint;
begin
  for r in select * from rrm_operations.audit_events where row_hash is null order by id loop
    s := nextval('rrm_operations.audit_chain_seq');
    update rrm_operations.audit_events
      set chain_seq = s, prev_hash = prev,
          row_hash = rrm_operations.audit_row_hash(prev, s, r.id, r.table_name, r.operation, r.old_record, r.new_record, r.recorded_at, r.actor, r.actor_user)
      where id = r.id
      returning row_hash into prev;
  end loop;
end $$;

create or replace function rrm_operations.audit_chain_link()
returns trigger language plpgsql set search_path = '' as $$
declare prev text;
begin
  perform pg_advisory_xact_lock(hashtext('rrm_audit_chain'));
  NEW.recorded_at := clock_timestamp();
  NEW.actor_user := (select auth.uid());
  NEW.actor := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email', current_user::text);
  NEW.actor_person := (select pa.person_code from rrm_operations.person_accounts pa where pa.user_id = NEW.actor_user);
  select a.row_hash into prev from rrm_operations.audit_events a order by a.chain_seq desc nulls last limit 1;
  NEW.chain_seq := nextval('rrm_operations.audit_chain_seq');
  NEW.prev_hash := prev;
  NEW.row_hash := rrm_operations.audit_row_hash(prev, NEW.chain_seq, NEW.id, NEW.table_name, NEW.operation, NEW.old_record, NEW.new_record, NEW.recorded_at, NEW.actor, NEW.actor_user);
  return NEW;
end $$;

create or replace function rrm_operations.audit_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Audit history is append-only: % is not allowed on rrm_operations.audit_events', TG_OP;
end $$;

drop trigger if exists audit_chain_link on rrm_operations.audit_events;
create trigger audit_chain_link before insert on rrm_operations.audit_events
  for each row execute function rrm_operations.audit_chain_link();
drop trigger if exists audit_immutable_row on rrm_operations.audit_events;
create trigger audit_immutable_row before update or delete on rrm_operations.audit_events
  for each row execute function rrm_operations.audit_immutable();
drop trigger if exists audit_immutable_truncate on rrm_operations.audit_events;
create trigger audit_immutable_truncate before truncate on rrm_operations.audit_events
  for each statement execute function rrm_operations.audit_immutable();

create unique index if not exists audit_events_chain_seq_key on rrm_operations.audit_events(chain_seq);

revoke update, delete, truncate on rrm_operations.audit_events from public, anon, authenticated, service_role;

create or replace function rrm_operations.verify_audit_chain()
returns table(total bigint, broken bigint, first_broken_seq bigint, last_seq bigint, last_hash text)
language sql stable security definer set search_path = '' as $$
  with c as (
    select a.chain_seq, a.row_hash,
      a.prev_hash is not distinct from lag(a.row_hash) over (order by a.chain_seq) as link_ok,
      a.row_hash = rrm_operations.audit_row_hash(a.prev_hash, a.chain_seq, a.id, a.table_name, a.operation, a.old_record, a.new_record, a.recorded_at, a.actor, a.actor_user) as hash_ok
    from rrm_operations.audit_events a)
  select count(*), count(*) filter (where not (link_ok and hash_ok)),
         min(chain_seq) filter (where not (link_ok and hash_ok)),
         max(chain_seq), (select row_hash from c order by chain_seq desc limit 1)
  from c
$$;

drop trigger if exists audit_change on rrm_operations.labor_entries;
create trigger audit_change after insert or update or delete on rrm_operations.labor_entries
  for each row execute function rrm_operations.audit_change();
drop trigger if exists audit_change on rrm_operations.person_accounts;
create trigger audit_change after insert or update or delete on rrm_operations.person_accounts
  for each row execute function rrm_operations.audit_change();

-- ---------------------------------------------------------------------------
-- 5. Scheduler + rotation baseline use the ACTUAL work date
-- ---------------------------------------------------------------------------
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
        -- Same baseline as rotation_deadlines: the latest real move (owner-reported or
        -- confirmed actual date) plus the minimum window, or a later planned date.
        and p_date >= greatest(
          greatest(t.last_reported_rotation,
            (select max(coalesce(s.actual_date, s.work_date)) from rrm_operations.tasks s where s.template_id = t.id and s.status = 'completed')) + t.min_days,
          t.next_planned_date)))
  on conflict (template_id, work_date) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace view rrm_operations.rotation_deadlines as
select t.id, t.title, t.entity_code, t.primary_person, t.next_planned_date, a.anchor_date,
       a.anchor_date + t.max_days as deadline_date,
       rrm_operations.rotation_color(rrm_operations.today_et() - a.anchor_date,
         case when t.min_days = t.max_days then t.max_days - 1 else t.min_days end, t.max_days) as color
from rrm_operations.templates t
cross join lateral (
  select greatest(t.last_reported_rotation,
    (select max(coalesce(s.actual_date, s.work_date)) from rrm_operations.tasks s where s.template_id = t.id and s.status = 'completed')) as anchor_date) a
where t.active and t.recurrence = 'window';

-- ---------------------------------------------------------------------------
-- 6. Kanban: one card per rotation, temporary-care review cards, not_done lane
-- ---------------------------------------------------------------------------
drop view if exists rrm_operations.kanban_board;
create view rrm_operations.kanban_board as
with today as (select rrm_operations.today_et() as d)
select 'task:' || s.id as card_id, s.title, s.entity_code, s.work_date as due_date,
  case s.status when 'not_done' then 'not done' else s.status end as status,
  case
    when s.status in ('scheduled','exception') and rd.color = 'red' then 'attention'
    when s.status = 'exception' or (s.status = 'scheduled' and s.work_date < today.d) then 'attention'
    when s.status = 'scheduled' and s.work_date = today.d then 'review'
    when s.status = 'completed' then 'completed'
    when s.status in ('cancelled','not_done') then 'inactive'
    else 'scheduled' end as lane,
  case
    when s.status in ('scheduled','exception') and rd.color = 'red' then 'red'
    when s.status = 'exception' or (s.status = 'scheduled' and s.work_date < today.d) then 'orange'
    when s.status = 'scheduled' and s.work_date = today.d then 'yellow'
    when s.status = 'completed' then 'green'
    when s.status in ('cancelled','not_done') then 'gray'
    else 'blue' end as color,
  s.planned_minutes, s.actual_minutes, s.assigned_person,
  concat_ws('; ', s.notes,
    case when rd.id is not null and s.status in ('scheduled','exception')
      then 'Rotation baseline: ' || coalesce(rd.anchor_date::text, 'unknown') || ', deadline: ' || coalesce(rd.deadline_date::text, 'unknown') end) as notes,
  s.id as task_id, s.template_id, s.category, s.actual_person, s.actual_date, s.confirmed_at, s.confirmed_by_person,
  rd.deadline_date as rotation_deadline, 'task'::text as card_kind
from rrm_operations.tasks s
cross join today
left join rrm_operations.rotation_deadlines rd on rd.id = s.template_id
union all
select 'template:' || t.id, t.title, t.entity_code, null::date, 'configuration required', 'attention', 'orange',
  t.standard_minutes, null::integer, t.primary_person,
  'Inactive template: verify assignment, entity, duration and recurrence before activation',
  null::bigint, t.id, t.category, null::text, null::date, null::timestamptz, null::text, null::date, 'template'
from rrm_operations.templates t
where not t.active and not t.temporary
union all
select 'rotation:' || r.id, r.title, r.entity_code, r.deadline_date,
  case when r.anchor_date is null then 'Rotation baseline unknown'
       when r.color = 'red' then 'Overdue' when r.color = 'orange' then 'Due'
       when r.color = 'yellow' then 'Upcoming' else 'Scheduled' end,
  case when r.color in ('red','orange') then 'attention' when r.color = 'yellow' then 'review' else 'scheduled' end,
  r.color, null::integer, null::integer, r.primary_person,
  concat('Rotation baseline: ', coalesce(r.anchor_date::text, 'unknown'), '; planned date: ', coalesce(r.next_planned_date::text, 'none')),
  null::bigint, r.id, 'rotation', null::text, null::date, null::timestamptz, null::text, r.deadline_date, 'rotation'
from rrm_operations.rotation_deadlines r
where not exists (select 1 from rrm_operations.tasks s where s.template_id = r.id and s.status in ('scheduled','exception'))
union all
select 'care-review:' || c.id, c.title || ' — temporary care review', null::text, c.review_on, 'review required', 'attention', 'orange',
  null::integer, null::integer, null::text,
  'Temporary care item is due for review. Record a real end date or a new review date; nothing ends automatically.',
  null::bigint, c.id, 'temporary care', null::text, null::date, null::timestamptz, null::text, null::date, 'care_review'
from rrm_operations.temporary_care_review c
where c.review_status = 'review required' and c.active
union all
select 'system:scheduler', 'Daily task generation has not run today', null::text, rrm_operations.today_et(), 'needs attention', 'attention', 'red',
  null::integer, null::integer, null::text,
  'No tasks exist for today. The nightly job retries until 4 AM Eastern; after that someone must check the scheduler.',
  null::bigint, null::bigint, 'system', null::text, null::date, null::timestamptz, null::text, null::date, 'system'
where extract(hour from now() at time zone 'America/New_York') >= 4
  and exists (select 1 from rrm_operations.templates t where t.active and t.recurrence = 'daily')
  and not exists (select 1 from rrm_operations.tasks s where s.work_date = rrm_operations.today_et());

-- ---------------------------------------------------------------------------
-- 7. Monthly reporting from confirmed labor entries only
-- ---------------------------------------------------------------------------
create or replace view rrm_operations.monthly_activity as
select s.entity_code,
  date_trunc('month', (e.started_at at time zone 'America/New_York'))::date as month,
  e.person_code as actual_person, s.category,
  count(distinct s.id) as completed_tasks,
  sum(e.minutes)::bigint as confirmed_minutes
from rrm_operations.labor_entries e
join rrm_operations.tasks s on s.id = e.task_id
where e.status = 'confirmed' and s.status = 'completed'
group by 1, 2, 3, 4;

-- ---------------------------------------------------------------------------
-- 8. Helpers
-- ---------------------------------------------------------------------------
create or replace function rrm_operations.recompute_task(p_task_id bigint)
returns void language plpgsql set search_path = '' as $$
declare tot integer; top_person text; first_day date; me text := rrm_operations.current_person();
begin
  select sum(e.minutes), min((e.started_at at time zone 'America/New_York')::date)
    into tot, first_day
    from rrm_operations.labor_entries e where e.task_id = p_task_id and e.status = 'confirmed';
  select e.person_code into top_person from rrm_operations.labor_entries e
    where e.task_id = p_task_id and e.status = 'confirmed'
    group by e.person_code order by sum(e.minutes) desc, min(e.started_at) limit 1;
  if tot is null then
    update rrm_operations.tasks set status = 'exception', actual_person = null, actual_minutes = null,
      actual_date = null, confirmed_at = null, confirmed_by = null, confirmed_by_person = null,
      notes = concat_ws('; ', notes, 'All labor entries voided; needs a new confirmation')
      where id = p_task_id;
  else
    update rrm_operations.tasks set status = 'completed', actual_person = top_person, actual_minutes = tot,
      actual_date = first_day, confirmed_at = now(), confirmed_by = (select auth.uid()), confirmed_by_person = me
      where id = p_task_id;
  end if;
end $$;

create or replace function rrm_operations.require_confirmer()
returns text language plpgsql stable security definer set search_path = '' as $$
declare me text := rrm_operations.current_person();
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if me is null or not rrm_operations.current_can_confirm() then
    raise exception 'This account is not authorized to confirm labor. Only linked confirmers (the owner and Amber) can.';
  end if;
  return me;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Signed-in RPCs (public schema so the website can call them; private
--    schema stays unexposed). All check identity server-side.
-- ---------------------------------------------------------------------------
create or replace function public.rrm_bo_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me text := rrm_operations.current_person();
begin
  if (select auth.uid()) is null then return jsonb_build_object('signed_in', false); end if;
  return jsonb_build_object('signed_in', true, 'person_code', me,
    'name', (select p.name from rrm_operations.people p where p.code = me),
    'can_confirm', rrm_operations.current_can_confirm(),
    'is_owner', coalesce(private.is_admin(), false),
    'today', rrm_operations.today_et());
end $$;

create or replace function public.rrm_bo_board(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f date := coalesce(p_from, rrm_operations.today_et() - 14); t date := coalesce(p_to, rrm_operations.today_et() + 14);
begin
  if rrm_operations.current_person() is null then raise exception 'This account is not linked to the back office'; end if;
  return jsonb_build_object(
    'today', rrm_operations.today_et(),
    'cards', coalesce((select jsonb_agg(to_jsonb(k) order by k.due_date nulls first, k.title)
       from rrm_operations.kanban_board k
       where k.card_kind <> 'task' or k.due_date between f and t
          or (k.status in ('scheduled','exception') and k.due_date < f)), '[]'::jsonb),
    'people', (select jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name) order by p.name) from rrm_operations.people p where p.active),
    'entities', (select jsonb_agg(jsonb_build_object('code', e.code, 'name', e.name) order by e.code) from rrm_operations.entities e));
end $$;

create or replace function public.rrm_bo_task(p_task_id bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if rrm_operations.current_person() is null then raise exception 'This account is not linked to the back office'; end if;
  return jsonb_build_object(
    'task', (select to_jsonb(s) from rrm_operations.tasks s where s.id = p_task_id),
    'entries', coalesce((select jsonb_agg(to_jsonb(e) - 'confirmed_by' - 'voided_by' order by e.started_at)
                from rrm_operations.labor_entries e where e.task_id = p_task_id), '[]'::jsonb));
end $$;

-- p_entries: [{"person_code":"amber","started_at":"2026-12-12T07:00:00-05:00","ended_at":"...","prefilled_unchanged":false}]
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
  update rrm_operations.tasks set status = 'not_done',
    notes = concat_ws('; ', notes, 'Not done (' || me || ', ' || to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') || ' ET): ' || trim(p_reason))
    where id = p_task_id and status in ('scheduled','exception');
  if not found then raise exception 'Only open tasks can be marked not done'; end if;
  return public.rrm_bo_task(p_task_id);
end $$;

create or replace function public.rrm_bo_void_entry(p_entry_id bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me text := rrm_operations.require_confirmer(); tid bigint;
begin
  if nullif(trim(p_reason), '') is null then raise exception 'Say why this entry is being voided'; end if;
  update rrm_operations.labor_entries set status = 'voided', voided_at = now(), voided_by = (select auth.uid()),
    voided_by_person = me, void_reason = trim(p_reason)
    where id = p_entry_id and status = 'confirmed' returning task_id into tid;
  if tid is null then raise exception 'Entry not found or already voided'; end if;
  perform rrm_operations.recompute_task(tid);
  return public.rrm_bo_task(tid);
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
        'minutes', e.minutes, 'status', e.status, 'confirmed_by', e.confirmed_by_person,
        'recorded_et', to_char(e.recorded_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI'),
        'recorded_late', e.recorded_at > e.ended_at + interval '48 hours',
        'times_prefilled_unchanged', e.times_prefilled_unchanged,
        'void_reason', e.void_reason) order by e.started_at)
      from rrm_operations.labor_entries e join rrm_operations.tasks s on s.id = e.task_id
      where e.started_at >= (m::timestamp at time zone 'America/New_York') and e.started_at < (n::timestamp at time zone 'America/New_York')), '[]'::jsonb),
    'audit', (select to_jsonb(v) from rrm_operations.verify_audit_chain() v));
end $$;

create or replace function public.rrm_bo_accounts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Owner only'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('person_code', p.code, 'name', p.name,
      'linked', pa.user_id is not null, 'email', u.email, 'can_confirm', pa.can_confirm, 'linked_at', pa.linked_at) order by p.name)
    from rrm_operations.people p
    left join rrm_operations.person_accounts pa on pa.person_code = p.code
    left join auth.users u on u.id = pa.user_id), '[]'::jsonb);
end $$;

create or replace function public.rrm_bo_link_account(p_person_code text, p_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Owner only'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'No account with that email yet. Ask them to create one on the account page first.'; end if;
  if not exists (select 1 from rrm_operations.people where code = p_person_code and active) then raise exception 'Unknown person'; end if;
  insert into rrm_operations.person_accounts(person_code, user_id, linked_by, notes)
  values (p_person_code, uid, (select auth.uid()), 'Linked by owner from back office Settings')
  on conflict (person_code) do update set user_id = excluded.user_id, linked_at = now(), linked_by = excluded.linked_by, notes = excluded.notes;
  return public.rrm_bo_accounts();
end $$;

-- ---------------------------------------------------------------------------
-- 10. Task guard: completion only through confirmed labor; no quiet reverts,
--     no inserted "completed" history, no moving dates of non-scheduled tasks.
-- ---------------------------------------------------------------------------
create or replace function rrm_operations.task_guard()
returns trigger language plpgsql set search_path = '' as $$
declare tot integer; n integer; first_day date;
begin
  if TG_OP = 'DELETE' then
    if OLD.status <> 'scheduled' then
      raise exception 'Only scheduled tasks can be deleted; % tasks are kept as history', OLD.status;
    end if;
    return OLD;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.status <> 'scheduled' or NEW.actual_person is not null or NEW.actual_minutes is not null
       or NEW.confirmed_at is not null or NEW.actual_date is not null then
      raise exception 'New tasks must start as scheduled with no actual labor; completion only comes from confirmed labor entries';
    end if;
    return NEW;
  end if;
  if OLD.status <> 'scheduled' and (NEW.work_date, NEW.template_id) is distinct from (OLD.work_date, OLD.template_id) then
    raise exception 'The date of a task that is no longer scheduled cannot be changed';
  end if;
  select coalesce(sum(e.minutes), 0), count(*), min((e.started_at at time zone 'America/New_York')::date)
    into tot, n, first_day
    from rrm_operations.labor_entries e where e.task_id = NEW.id and e.status = 'confirmed';
  if NEW.status = 'completed' and (n = 0 or NEW.actual_minutes is distinct from tot
       or NEW.actual_date is distinct from first_day or NEW.confirmed_at is null) then
    raise exception 'A task can only be completed through confirmed labor entries with start and end times';
  end if;
  if NEW.status <> 'completed' and n > 0 then
    raise exception 'This task has confirmed labor; void those entries with a reason before changing its status';
  end if;
  return NEW;
end $$;
drop trigger if exists task_guard on rrm_operations.tasks;
create trigger task_guard before insert or update or delete on rrm_operations.tasks
  for each row execute function rrm_operations.task_guard();

-- A reported move date cannot be in the future.
create or replace function rrm_operations.template_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if NEW.last_reported_rotation > rrm_operations.today_et() then
    raise exception 'A reported rotation date cannot be in the future';
  end if;
  return NEW;
end $$;
drop trigger if exists template_guard on rrm_operations.templates;
create trigger template_guard before insert or update of last_reported_rotation on rrm_operations.templates
  for each row execute function rrm_operations.template_guard();

-- Temporary care review: set the next review date, or record a real end date.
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
    if p_end_date < rrm_operations.today_et() - 7 then raise exception 'End date is more than 7 days ago; record older history with evidence instead'; end if;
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

-- ---------------------------------------------------------------------------
-- 11. Nightly job: retry each hour until 4 AM Eastern (generation is idempotent)
-- ---------------------------------------------------------------------------
select cron.alter_job(
  (select jobid from cron.job where jobname = 'rrm_daily_operations'),
  command := $cmd$do $run$ declare d date := (now() at time zone 'America/New_York')::date; begin if extract(hour from now() at time zone 'America/New_York') < 4 then perform rrm_operations.review_temporary_care(d); perform rrm_operations.generate_tasks(d); end if; end $run$;$cmd$)
where exists (select 1 from cron.job where jobname = 'rrm_daily_operations');

revoke all on function public.rrm_bo_review_temporary_care(bigint, date, date, text) from public, anon;
grant execute on function public.rrm_bo_review_temporary_care(bigint, date, date, text) to authenticated;

revoke all on function public.rrm_bo_me(), public.rrm_bo_board(date, date), public.rrm_bo_task(bigint),
  public.rrm_bo_confirm_task(bigint, jsonb, text, text), public.rrm_bo_mark_not_done(bigint, text),
  public.rrm_bo_void_entry(bigint, text), public.rrm_bo_monthly_report(date),
  public.rrm_bo_accounts(), public.rrm_bo_link_account(text, text) from public, anon;
grant execute on function public.rrm_bo_me(), public.rrm_bo_board(date, date), public.rrm_bo_task(bigint),
  public.rrm_bo_confirm_task(bigint, jsonb, text, text), public.rrm_bo_mark_not_done(bigint, text),
  public.rrm_bo_void_entry(bigint, text), public.rrm_bo_monthly_report(date),
  public.rrm_bo_accounts(), public.rrm_bo_link_account(text, text) to authenticated;

revoke all on function rrm_operations.current_person(), rrm_operations.current_can_confirm(),
  rrm_operations.require_confirmer(), rrm_operations.verify_audit_chain(), rrm_operations.recompute_task(bigint)
  from public, anon, authenticated;
