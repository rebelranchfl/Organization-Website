-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
-- Owner-approved 2026-12-10:
--   1. Holidays close EVERYTHING you book (every booking type, every RBAP class and picnic).
--      Holidays repeat every year and their dates are worked out automatically (Thanksgiving moves
--      on its own). Each holiday has an on/off switch; the owner can add her own (fixed date every
--      year, "3rd Monday of January" style, days from Easter, or a one-time date range like a
--      vacation week). Juneteenth is intentionally NOT included (owner decision).
--   2. "Limit how many groups I take per day" switch, with separate numbers for weekdays and
--      weekends (RBAP classes and picnics only).
-- Availability is decided in two database functions: public.booking_slots (all booking types)
-- and public.rbap_day_blocks (RBAP). Both get one added holiday check; nothing else changes.

-- ---------------------------------------------------------------------------
-- Holidays
-- ---------------------------------------------------------------------------
create table public.booking_holidays (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  rule text not null check (rule in ('fixed', 'nth_weekday', 'easter', 'range')),
  month smallint check (month between 1 and 12),
  day smallint check (day between 1 and 31),
  weekday smallint check (weekday between 0 and 6),     -- 0 = Sunday
  nth smallint check (nth in (-1, 1, 2, 3, 4, 5)),       -- -1 = last
  offset_days smallint not null default 0 check (offset_days between -60 and 60),
  start_date date,
  end_date date,
  active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  constraint booking_holidays_rule_fields check (
    (rule = 'fixed' and month is not null and day is not null)
    or (rule = 'nth_weekday' and month is not null and weekday is not null and nth is not null)
    or (rule = 'easter')
    or (rule = 'range' and start_date is not null and end_date is not null and end_date >= start_date
        and end_date - start_date <= 366)
  )
);

alter table public.booking_holidays enable row level security;
revoke all on public.booking_holidays from anon, authenticated, public;
grant all on public.booking_holidays to service_role;
grant select, insert, update, delete on public.booking_holidays to authenticated;
create policy booking_holidays_admin_all on public.booking_holidays
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- Easter Sunday (Gregorian calendar, anonymous algorithm).
create or replace function public.booking_easter(p_year integer)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare a int; b int; c int; d int; e int; f int; g int; h int; i int; k int; l int; m int; mo int; dy int;
begin
  a := p_year % 19; b := p_year / 100; c := p_year % 100; d := b / 4; e := b % 4;
  f := (b + 8) / 25; g := (b - f + 1) / 3; h := (19 * a + b - d - g + 15) % 30;
  i := c / 4; k := c % 4; l := (32 + 2 * e + 2 * i - h - k) % 7; m := (a + 11 * h + 22 * l) / 451;
  mo := (h + l - 7 * m + 114) / 31; dy := ((h + l - 7 * m + 114) % 31) + 1;
  return make_date(p_year, mo, dy);
end;
$$;

-- Every holiday day between two dates (active and switched-off ones; the caller filters).
create or replace function public.booking_holiday_days(p_from date, p_to date)
returns table (holiday_id uuid, name text, day date, active boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  h public.booking_holidays%rowtype;
  y integer;
  base date;
  first_of_month date;
  dd date;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3700 then
    return;
  end if;
  for h in select * from public.booking_holidays loop
    if h.rule = 'range' then
      for dd in select g::date from generate_series(greatest(h.start_date, p_from), least(h.end_date, p_to), interval '1 day') g loop
        holiday_id := h.id; name := h.name; day := dd; active := h.active;
        return next;
      end loop;
      continue;
    end if;
    -- One year either side so offsets that cross New Year still land.
    for y in (extract(year from p_from)::int - 1) .. (extract(year from p_to)::int + 1) loop
      base := null;
      if h.rule = 'fixed' then
        if h.day <= extract(day from (make_date(y, h.month, 1) + interval '1 month - 1 day'))::int then
          base := make_date(y, h.month, h.day);
        end if;
      elsif h.rule = 'easter' then
        base := public.booking_easter(y);
      elsif h.rule = 'nth_weekday' then
        first_of_month := make_date(y, h.month, 1);
        if h.nth = -1 then
          base := (first_of_month + interval '1 month - 1 day')::date;
          base := base - ((extract(dow from base)::int - h.weekday + 7) % 7);
        else
          base := first_of_month + ((h.weekday - extract(dow from first_of_month)::int + 7) % 7) + (h.nth - 1) * 7;
          if extract(month from base)::int <> h.month then
            base := null;
          end if;
        end if;
      end if;
      if base is not null then
        dd := base + h.offset_days;
        if dd between p_from and p_to then
          holiday_id := h.id; name := h.name; day := dd; active := h.active;
          return next;
        end if;
      end if;
    end loop;
  end loop;
end;
$$;

create or replace function public.booking_is_holiday(p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.booking_holiday_days(p_day, p_day) x where x.active);
$$;

revoke all on function public.booking_easter(integer) from public, anon;
revoke all on function public.booking_holiday_days(date, date) from public, anon;
revoke all on function public.booking_is_holiday(date) from public, anon;
grant execute on function public.booking_easter(integer) to authenticated, service_role;
grant execute on function public.booking_holiday_days(date, date) to authenticated, service_role;
grant execute on function public.booking_is_holiday(date) to authenticated, service_role;

insert into public.booking_holidays (name, rule, month, day, weekday, nth, offset_days, sort_order) values
  ('New Year’s Day', 'fixed', 1, 1, null, null, 0, 10),
  ('Martin Luther King Jr. Day', 'nth_weekday', 1, null, 1, 3, 0, 20),
  ('Presidents Day', 'nth_weekday', 2, null, 1, 3, 0, 30),
  ('Easter Sunday', 'easter', null, null, null, null, 0, 40),
  ('Memorial Day', 'nth_weekday', 5, null, 1, -1, 0, 50),
  ('Fourth of July', 'fixed', 7, 4, null, null, 0, 60),
  ('Labor Day', 'nth_weekday', 9, null, 1, 1, 0, 70),
  ('Thanksgiving', 'nth_weekday', 11, null, 4, 4, 0, 80),
  ('Day after Thanksgiving', 'nth_weekday', 11, null, 4, 4, 1, 90),
  ('Christmas Eve', 'fixed', 12, 24, null, null, 0, 100),
  ('Christmas Day', 'fixed', 12, 25, null, null, 0, 110),
  ('New Year’s Eve', 'fixed', 12, 31, null, null, 0, 120);

-- Add the holiday check to both availability functions (same place as "Closed all day").
do $migration$
declare
  old_guard constant text := E'    if exists (\n      select 1 from public.booking_date_overrides o\n      where o.date = d and o.closed';
  new_guard constant text := E'    if public.booking_is_holiday(d) or exists (\n      select 1 from public.booking_date_overrides o\n      where o.date = d and o.closed';
  def text;
begin
  def := pg_get_functiondef('public.booking_slots(uuid,date,date,uuid)'::regprocedure);
  if position(old_guard in def) = 0 then raise exception 'Unexpected booking_slots closed-day check'; end if;
  execute replace(def, old_guard, new_guard);

  def := pg_get_functiondef('public.rbap_day_blocks(uuid,date,date)'::regprocedure);
  if position(old_guard in def) = 0 then raise exception 'Unexpected rbap_day_blocks closed-day check'; end if;
  execute replace(def, old_guard, new_guard);
end;
$migration$;

-- ---------------------------------------------------------------------------
-- Groups per day: on/off switch, weekday and weekend numbers
-- ---------------------------------------------------------------------------
alter table public.rbap_settings add column groups_limit_on boolean not null default true;
alter table public.rbap_settings add column max_groups_weekday integer check (max_groups_weekday between 1 and 50);
alter table public.rbap_settings add column max_groups_weekend integer check (max_groups_weekend between 1 and 50);
update public.rbap_settings
   set groups_limit_on = max_groups_per_day is not null,
       max_groups_weekday = coalesce(max_groups_per_day, 1),
       max_groups_weekend = coalesce(max_groups_per_day, 1);

do $migration$
declare
  old_limit constant text := 'when cfg.max_groups_per_day is not null and groups_on_day >= cfg.max_groups_per_day then ''booked''';
  new_limit constant text := 'when cfg.groups_limit_on and groups_on_day >= coalesce(case when extract(dow from d)::int in (0, 6) then cfg.max_groups_weekend else cfg.max_groups_weekday end, 1) then ''booked''';
  def text := pg_get_functiondef('public.rbap_day_blocks(uuid,date,date)'::regprocedure);
begin
  if position(old_limit in def) = 0 then raise exception 'Unexpected rbap_day_blocks group limit'; end if;
  execute replace(def, old_limit, new_limit);
end;
$migration$;
