-- RRM Back Office release 2: fixes from independent verification round 2 (R2-1..R2-6, view security).
-- AI-Agent: Claude (claude-opus-5-5) · Session: RRM Back Office — Build back office Kanban and confirmations (2026-12-12)

-- R2-1, R2-4: tasks may only be inserted for recent/near dates; completed actual_person must match the entries.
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
    if NEW.work_date < rrm_operations.today_et() - 7 or NEW.work_date > rrm_operations.today_et() + 90 then
      raise exception 'New tasks must be dated within the last 7 days or the next 90 days';
    end if;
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

-- R2-5: reject timestamps without an explicit offset.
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
    if coalesce(x ->> 'started_at', '') !~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' or coalesce(x ->> 'ended_at', '') !~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' then
      raise exception 'Start and end times must include a time zone offset';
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


-- R2-6: a rotation with a planned date but no baseline shows as planned, coloured by the planned date.
create or replace view rrm_operations.kanban_board as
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
select 'rotation:' || r.id, r.title, r.entity_code, coalesce(r.deadline_date, r.next_planned_date),
  case when r.anchor_date is null and r.next_planned_date is null then 'Rotation baseline unknown'
       when r.anchor_date is null and r.next_planned_date < rrm_operations.today_et() then 'Planned date passed'
       when r.anchor_date is null then 'Planned'
       when r.color = 'red' then 'Overdue' when r.color = 'orange' then 'Due'
       when r.color = 'yellow' then 'Upcoming' else 'Scheduled' end,
  case when r.anchor_date is null and r.next_planned_date is not null then
         case when r.next_planned_date < rrm_operations.today_et() then 'attention'
              when r.next_planned_date = rrm_operations.today_et() then 'review' else 'scheduled' end
       when r.color in ('red','orange') then 'attention' when r.color = 'yellow' then 'review' else 'scheduled' end,
  case when r.anchor_date is null and r.next_planned_date is not null then
         case when r.next_planned_date < rrm_operations.today_et() then 'orange'
              when r.next_planned_date = rrm_operations.today_et() then 'yellow' else 'blue' end
       else r.color end,
  null::integer, null::integer, r.primary_person,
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


-- Restore security_invoker on views recreated in release 1 (RPCs are security definer and unaffected).
alter view rrm_operations.kanban_board set (security_invoker = true);
alter view rrm_operations.rotation_deadlines set (security_invoker = true);
alter view rrm_operations.monthly_activity set (security_invoker = true);
revoke all on rrm_operations.kanban_board, rrm_operations.rotation_deadlines, rrm_operations.monthly_activity from public, anon, authenticated;

-- R2-3: TRUNCATE is blocked on every back-office table that holds records.
create or replace function rrm_operations.block_truncate()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'TRUNCATE is not allowed on rrm_operations.%; records are kept as history', TG_TABLE_NAME;
end $$;
do $$
declare t text;
begin
  foreach t in array array['tasks','labor_entries','templates','person_accounts','documents','entities','people','evidence','coverage','capital','milestones','rates','authorities'] loop
    execute format('drop trigger if exists block_truncate on rrm_operations.%I', t);
    execute format('create trigger block_truncate before truncate on rrm_operations.%I for each statement execute function rrm_operations.block_truncate()', t);
  end loop;
end $$;

-- R2-2: anchor the chain head in a separate append-only table every hour, so deleting
-- the newest audit rows no longer passes verification.
create table if not exists rrm_operations.audit_anchors (
  id bigint generated always as identity primary key,
  anchored_at timestamptz not null default clock_timestamp(),
  chain_seq bigint not null,
  row_hash text not null,
  total bigint not null
);
alter table rrm_operations.audit_anchors enable row level security;
revoke all on rrm_operations.audit_anchors from public, anon, authenticated, service_role;
create or replace function rrm_operations.anchor_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Audit anchors are append-only: % is not allowed', TG_OP;
end $$;
drop trigger if exists anchor_immutable_row on rrm_operations.audit_anchors;
create trigger anchor_immutable_row before update or delete on rrm_operations.audit_anchors
  for each row execute function rrm_operations.anchor_immutable();
drop trigger if exists anchor_immutable_truncate on rrm_operations.audit_anchors;
create trigger anchor_immutable_truncate before truncate on rrm_operations.audit_anchors
  for each statement execute function rrm_operations.anchor_immutable();

create or replace function rrm_operations.anchor_audit_chain()
returns void language plpgsql set search_path = '' as $$
declare s bigint; h text; c bigint;
begin
  perform pg_advisory_xact_lock(hashtext('rrm_audit_chain'));
  select a.chain_seq, a.row_hash into s, h from rrm_operations.audit_events a order by a.chain_seq desc limit 1;
  select count(*) into c from rrm_operations.audit_events;
  if s is null then return; end if;
  if exists (select 1 from rrm_operations.audit_anchors x where x.chain_seq = s and x.row_hash = h) then return; end if;
  insert into rrm_operations.audit_anchors(chain_seq, row_hash, total) values (s, h, c);
end $$;
revoke all on function rrm_operations.anchor_audit_chain() from public, anon, authenticated;

drop function if exists rrm_operations.verify_audit_chain();
create function rrm_operations.verify_audit_chain()
returns table(total bigint, broken bigint, first_broken_seq bigint, last_seq bigint, last_hash text,
              anchor_ok boolean, anchor_seq bigint, anchored_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with c as (
    select a.chain_seq, a.row_hash,
      a.prev_hash is not distinct from lag(a.row_hash) over (order by a.chain_seq) as link_ok,
      a.row_hash = rrm_operations.audit_row_hash(a.prev_hash, a.chain_seq, a.id, a.table_name, a.operation, a.old_record, a.new_record, a.recorded_at, a.actor, a.actor_user) as hash_ok
    from rrm_operations.audit_events a),
  anc as (select x.chain_seq, x.row_hash, x.anchored_at from rrm_operations.audit_anchors x order by x.id desc limit 1)
  select count(*), count(*) filter (where not (link_ok and hash_ok)),
         min(chain_seq) filter (where not (link_ok and hash_ok)),
         max(chain_seq), (select row_hash from c order by chain_seq desc limit 1),
         coalesce((select exists (select 1 from c where c.chain_seq = anc.chain_seq and c.row_hash = anc.row_hash) from anc), true),
         (select anc.chain_seq from anc), (select anc.anchored_at from anc)
  from c
$$;
revoke all on function rrm_operations.verify_audit_chain() from public, anon, authenticated;

select rrm_operations.anchor_audit_chain();
select cron.schedule('rrm_audit_anchor', '15 * * * *', $job$select rrm_operations.anchor_audit_chain();$job$);
