-- AI-Agent: Claude Code (Claude Opus 5.6) · Session: Sweep back office for Lean improvements (2026-12-24)
-- Owner instruction 2026-12-24: "Fix what you can fix without me. Publish now."
--
-- 1. The hourly unpaid auto-cancel (owner-approved 2026-09-25) never ran: the server role was not
--    allowed to call booking_cancel_unpaid(). It can now, but only after a warning has gone out.
-- 2. Confirmed class, picnic and visit requests get a reminder like every other booking.
-- 3. The two booking paths now wait for the same lock, so they cannot both take one time.
-- 4. The owner is emailed about things that are waiting (owner_alerts_claim).

-- 1. Warn first, then cancel ------------------------------------------------------------------
alter table public.booking_bookings add column if not exists payment_warning_sent_at timestamptz;

-- Hours between the warning and the cancellation: 6, or half the deadline when that is shorter.
create or replace function private.booking_warning_lead()
returns interval language sql stable set search_path to '' as $$
  select make_interval(mins => (least(6, coalesce((select s.unpaid_cancel_hours from public.booking_settings s where s.id), 24) / 2.0) * 60)::integer);
$$;
revoke all on function private.booking_warning_lead() from public, anon, authenticated;

create or replace function public.booking_claim_payment_warnings()
returns table (id uuid, cancels_at timestamptz)
language plpgsql security definer set search_path to '' as $$
declare hrs interval; lead_time interval := private.booking_warning_lead();
begin
  select make_interval(hours => coalesce(s.unpaid_cancel_hours, 24)) into hrs from public.booking_settings s where s.id;
  return query
  update public.booking_bookings b
     set payment_warning_sent_at = now()
   where b.id in (
     select x.id from public.booking_bookings x
     join public.booking_event_types t on t.id = x.event_type_id
     where t.payment_required and x.status = 'confirmed' and x.paid_at is null
       and x.payment_warning_sent_at is null and x.start_at > now()
       and x.created_at <= now() - (hrs - lead_time)
     for update of x skip locked)
  returning b.id, greatest(b.created_at + hrs, now() + lead_time);
end $$;
revoke all on function public.booking_claim_payment_warnings() from public, anon, authenticated;
grant execute on function public.booking_claim_payment_warnings() to service_role;

create or replace function public.booking_cancel_unpaid()
returns setof public.booking_bookings
language plpgsql security definer set search_path to '' as $$
declare hrs integer; lead_time interval := private.booking_warning_lead();
begin
  select s.unpaid_cancel_hours into hrs from public.booking_settings s where s.id;
  hrs := coalesce(hrs, 24);
  return query
  update public.booking_bookings b
     set status = 'cancelled', cancelled_at = now(), cancelled_by = 'system'
   where b.id in (
     select x.id from public.booking_bookings x
     join public.booking_event_types t on t.id = x.event_type_id
     where t.payment_required
       and x.status = 'confirmed'
       and x.paid_at is null
       and x.start_at > now()
       and x.created_at <= now() - make_interval(hours => hrs)
       and x.payment_warning_sent_at <= now() - lead_time
     for update of x skip locked)
  returning b.*;
end $$;
revoke all on function public.booking_cancel_unpaid() from public, anon, authenticated;
grant execute on function public.booking_cancel_unpaid() to service_role;

-- 2 and 3. Small edits to the two request functions, made on their current text -----------------
do $$
declare
  d text; n text;
  old_lock constant text := 'pg_advisory_xact_lock(hashtext(''booking_all_types''))';
  new_lock constant text := 'pg_advisory_xact_lock(hashtextextended(''booking_all_types'', 0))';
  old_end constant text := '  update public.rbap_requests set status = ''confirmed'', booking_ids = keep';
begin
  d := pg_get_functiondef('public.rbap_request_create(jsonb)'::regprocedure);
  n := replace(d, old_lock, new_lock);
  if n = d then raise exception 'rbap_request_create: lock line not found'; end if;
  execute n;

  d := pg_get_functiondef('public.rbap_request_confirm(uuid, timestamptz[])'::regprocedure);
  n := replace(d, old_lock, new_lock);
  if n = d then raise exception 'rbap_request_confirm: lock line not found'; end if;
  d := n;
  n := replace(d, old_end,
    '  -- Holds are saved as "already reminded". A confirmed date gets a reminder, unless it is so close' || chr(10) ||
    '  -- that the confirmation email is the reminder.' || chr(10) ||
    '  update public.booking_bookings b set reminder_sent_at = null' || chr(10) ||
    '   where b.id = any (keep) and b.start_at > now() + make_interval(hours => coalesce(' || chr(10) ||
    '     (select s.reminder_hours_before from public.booking_settings s where s.id), 24));' || chr(10) || chr(10) || old_end);
  if n = d then raise exception 'rbap_request_confirm: final update not found'; end if;
  execute n;
end $$;

-- 4. Owner alerts --------------------------------------------------------------------------------
create table if not exists private.owner_alerts (
  alert_key text primary key,
  claimed_at timestamptz not null default now()
);
alter table private.owner_alerts enable row level security;
revoke all on private.owner_alerts from public, anon, authenticated, service_role;

-- Each waiting item is handed out once. No customer names, contacts or messages are included.
create or replace function public.owner_alerts_claim()
returns table (alert_key text, headline text, detail text, link text)
language sql security definer set search_path to '' as $$
  with found as (
    select 'flag:' || t.id || ':' || extract(epoch from t.flagged_at)::bigint as k,
           'Escalated: ' || t.title as headline, coalesce(t.flag_note, 'No note was added.') as detail,
           'back-office.html' as link
      from rrm_operations.tasks t
     where t.flag = 'escalated' and t.flagged_at > now() - interval '7 days'
    union all
    select 'inquiry:' || i.id, 'A question is waiting in your Rebel Ranch Local shop',
           'Received ' || to_char(i.created_at at time zone 'America/New_York', 'Mon FMDD, FMHH:MI AM') || '. Not answered yet.',
           'marketplace-seller-dashboard.html'
      from public.seller_inquiries i
      join public.seller_profiles s on s.id = i.seller_profile_id
     where i.responded_at is null
       and exists (select 1 from public.user_roles r where r.user_id = s.owner_user_id and r.role = 'admin')
    union all
    select 'order:' || o.id, 'Order ' || o.order_number || ' in your Rebel Ranch Local shop has had no answer for a day',
           'Received ' || to_char(o.created_at at time zone 'America/New_York', 'Mon FMDD, FMHH:MI AM') || '.',
           'marketplace-seller-dashboard.html#orders'
      from public.seller_orders o
      join public.seller_profiles s on s.id = o.seller_profile_id
     where o.status = 'new' and o.created_at < now() - interval '24 hours'
       and exists (select 1 from public.user_roles r where r.user_id = s.owner_user_id and r.role = 'admin')
    union all
    select 'request:' || q.id, 'A ' || case q.kind when 'course' then 'class' else q.kind end || ' request has waited a day for your answer',
           q.offering_label || '. Its dates are held until you confirm or decline.', 'booking-admin.html'
      from public.rbap_requests q
     where q.status = 'requested' and q.created_at < now() - interval '24 hours'
    union all
    select 'email:' || e.id, 'An email to a customer did not go out',
           'Type: ' || replace(e.type, '_', ' ') || '. Open Needs You to see who it was for, and contact them yourself.', 'booking-admin.html'
      from public.booking_email_log e
     where e.status in ('failed', 'skipped') and e.type <> 'owner_alert' and e.sent_at > now() - interval '2 days'
  ), claimed as (
    insert into private.owner_alerts (alert_key) select f.k from found f on conflict do nothing returning owner_alerts.alert_key
  )
  select f.k, f.headline, f.detail, f.link from found f join claimed c on c.alert_key = f.k;
$$;
revoke all on function public.owner_alerts_claim() from public, anon, authenticated;
grant execute on function public.owner_alerts_claim() to service_role;

-- Puts alerts back when the email did not send, so the next hourly run tries again.
create or replace function public.owner_alerts_release(p_keys text[])
returns void language sql security definer set search_path to '' as $$
  delete from private.owner_alerts where alert_key = any (p_keys);
$$;
revoke all on function public.owner_alerts_release(text[]) from public, anon, authenticated;
grant execute on function public.owner_alerts_release(text[]) to service_role;

-- Runs the hourly job straight away for an escalated flag or a new shop question.
-- A problem here never blocks the flag or the question from being saved.
create or replace function private.owner_alerts_now()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  begin
    perform net.http_post(
      url := 'https://dfrwxpuojeiykaignyny.supabase.co/functions/v1/booking-reminders',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-booking-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'booking_cron_secret')),
      body := '{}'::jsonb, timeout_milliseconds := 30000);
  exception when others then
    raise warning 'owner_alerts_now: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.owner_alerts_now() from public, anon, authenticated;

drop trigger if exists owner_alert_on_escalate on rrm_operations.tasks;
create trigger owner_alert_on_escalate after update of flag on rrm_operations.tasks
  for each row when (new.flag = 'escalated' and old.flag is distinct from new.flag)
  execute function private.owner_alerts_now();

drop trigger if exists owner_alert_on_inquiry on public.seller_inquiries;
create trigger owner_alert_on_inquiry after insert on public.seller_inquiries
  for each row execute function private.owner_alerts_now();
