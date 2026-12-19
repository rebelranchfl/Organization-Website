-- RRM back office: owner reminders on the board, plus an automatic card when organization records need review.
-- AI-Agent: Claude (claude-opus-5-5) · Session: Business Org — FFN governing documents and org records (2026-12-19)
-- Owner direction 2026-12-19: "remind me in back office I need to upload that."
-- Reminders show in Needs attention from their due date; the owner taps Done. Agents add reminders with
-- rrm_operations.add_owner_reminder(...). The kanban_board view below is the existing definition with two
-- card kinds appended ('reminder', 'records'); every earlier card is unchanged.

create table if not exists rrm_operations.owner_reminders (
  id bigint generated always as identity primary key,
  title text not null check (length(btrim(title)) between 1 and 200),
  notes text check (length(notes) <= 1000),
  due_date date not null default rrm_operations.today_et(),
  entity_code text references rrm_operations.entities(code),
  created_by text not null,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by_person text
);
alter table rrm_operations.owner_reminders enable row level security;
revoke all on rrm_operations.owner_reminders from public, anon, authenticated;
drop trigger if exists audit_change on rrm_operations.owner_reminders;
create trigger audit_change after insert or update or delete on rrm_operations.owner_reminders
  for each row execute function rrm_operations.audit_change();

create or replace function rrm_operations.add_owner_reminder(p_title text, p_notes text, p_due date, p_created_by text, p_entity_code text default null)
returns bigint language sql security definer set search_path = '' as $$
  insert into rrm_operations.owner_reminders (title, notes, due_date, created_by, entity_code)
  values (btrim(p_title), nullif(btrim(p_notes), ''), coalesce(p_due, rrm_operations.today_et()), btrim(p_created_by), nullif(p_entity_code, ''))
  returning id
$$;
revoke all on function rrm_operations.add_owner_reminder(text, text, date, text, text) from public, anon, authenticated;

-- Owner adds a reminder from the board.
create or replace function public.rrm_bo_reminder_add(p_title text, p_notes text default null, p_due date default null)
returns bigint language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Only the owner can add reminders'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'A reminder needs a title'; end if;
  return rrm_operations.add_owner_reminder(p_title, p_notes, p_due, 'owner: ' || coalesce(rrm_operations.current_person(), 'admin'));
end $$;

-- Owner marks a reminder done (kept in history, not deleted).
create or replace function public.rrm_bo_reminder_done(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then raise exception 'Only the owner can clear reminders'; end if;
  update rrm_operations.owner_reminders set done_at = now(), done_by_person = rrm_operations.current_person()
  where id = p_id and done_at is null;
  if not found then raise exception 'Reminder not found or already done'; end if;
end $$;
revoke all on function public.rrm_bo_reminder_add(text, text, date), public.rrm_bo_reminder_done(bigint) from public, anon;
grant execute on function public.rrm_bo_reminder_add(text, text, date), public.rrm_bo_reminder_done(bigint) to authenticated;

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
            ELSE s.status
        END AS status,
        CASE
            WHEN (s.status = ANY (ARRAY['scheduled'::text, 'exception'::text])) AND rd.color = 'red'::text THEN 'attention'::text
            WHEN s.status = 'exception'::text OR s.status = 'scheduled'::text AND s.work_date < today.d THEN 'attention'::text
            WHEN s.status = 'scheduled'::text AND s.work_date = today.d THEN 'review'::text
            WHEN s.status = 'completed'::text THEN 'completed'::text
            WHEN s.status = ANY (ARRAY['cancelled'::text, 'not_done'::text]) THEN 'inactive'::text
            ELSE 'scheduled'::text
        END AS lane,
        CASE
            WHEN (s.status = ANY (ARRAY['scheduled'::text, 'exception'::text])) AND rd.color = 'red'::text THEN 'red'::text
            WHEN s.status = 'exception'::text OR s.status = 'scheduled'::text AND s.work_date < today.d THEN 'orange'::text
            WHEN s.status = 'scheduled'::text AND s.work_date = today.d THEN 'yellow'::text
            WHEN s.status = 'completed'::text THEN 'green'::text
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
