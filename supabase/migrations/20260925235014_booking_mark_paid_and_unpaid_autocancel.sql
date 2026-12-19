-- AI-Agent: Claude Code (Claude Opus 5.5) · Session: RRM Back Office, website workstream 2026-12-12
-- Recovered from the live database. This migration was applied to production on 2026-09-25
-- (supabase_migrations version 20260925235014) but was never committed to the repository.
-- Text below is the exact applied SQL. Adds paid tracking, the owner's unpaid-cancel deadline,
-- an admin-only "mark paid" function, and the hourly unpaid auto-cancel used by booking-reminders.

alter table public.booking_bookings add column if not exists paid_at timestamptz;
alter table public.booking_bookings add column if not exists paid_marked_by uuid;

alter table public.booking_settings
  add column if not exists unpaid_cancel_hours integer not null default 24;
do $$ begin
  alter table public.booking_settings add constraint booking_settings_unpaid_cancel_hours_check
    check (unpaid_cancel_hours between 1 and 720);
exception when duplicate_object then null; end $$;

alter table public.booking_bookings drop constraint if exists booking_bookings_cancelled_by_check;
alter table public.booking_bookings add constraint booking_bookings_cancelled_by_check
  check (cancelled_by is null or cancelled_by in ('visitor','admin','system'));

create or replace function public.booking_mark_paid(p_booking_id uuid, p_paid boolean default true)
returns timestamptz
language plpgsql
security definer
set search_path to ''
as $$
declare v_paid timestamptz;
begin
  if not private.is_admin() then raise exception 'booking:admin_only'; end if;
  update public.booking_bookings
     set paid_at = case when p_paid then coalesce(paid_at, now()) else null end,
         paid_marked_by = case when p_paid then (select auth.uid()) else null end
   where id = p_booking_id and status = 'confirmed'
  returning paid_at into v_paid;
  if not found then raise exception 'booking:not_active'; end if;
  return v_paid;
end $$;
revoke all on function public.booking_mark_paid(uuid, boolean) from public, anon;
grant execute on function public.booking_mark_paid(uuid, boolean) to authenticated;

create or replace function public.booking_cancel_unpaid()
returns setof public.booking_bookings
language plpgsql
set search_path to ''
as $$
declare hrs integer;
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
     for update of x skip locked)
  returning b.*;
end $$;
revoke all on function public.booking_cancel_unpaid() from public, anon, authenticated;
