-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
-- Owner-approved 2026-12-09.
--
-- Moves everything the owner edits for Roots, Boots & Animal Poops into the database so it
-- is controlled from booking-admin.html instead of by editing code:
--   * rbap_subjects   – course subjects, descriptions, instructor bios, linked booking type
--   * rbap_offerings  – formats and prices per subject (intro workshop, four-session course)
--   * rbap_settings   – groups per day, students per group, Private Picnic prices/guests,
--                       class picnic add-on price
--   * rbap_copy       – page wording (every sentence shown around enrollment and the picnic)
--   * rbap_requests   – enrollment / picnic requests saved for owner review
-- New functions:
--   * rbap_day_blocks(type, from, to) – every block on open days with status open|booked
--     (a day is "booked" once it holds the allowed number of confirmed RBAP groups)
--   * rbap_request_create(jsonb)      – public: save a request (Formspree email still sent)
--   * rbap_request_confirm(id, starts[]) – admin: turn a request into confirmed booking(s)
-- Also: creates the "Private Picnic on the Farm" booking type, and replaces the weekly hours
-- of the RBAP booking types only (other booking types are untouched):
--   classes Mon–Fri 10:00–12:00 and 1:30–3:30 (2 hours); picnic every day 12:00–1:30.
-- The owner can change all hours later in Weekly Hours.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.rbap_settings (
  id boolean primary key default true check (id),
  max_groups_per_day integer check (max_groups_per_day is null or max_groups_per_day between 1 and 50),
  max_students integer not null default 4 check (max_students between 1 and 50),
  picnic_active boolean not null default true,
  picnic_event_type_id uuid references public.booking_event_types(id) on delete set null,
  picnic_base_cents integer not null default 7000 check (picnic_base_cents >= 0),
  picnic_included_guests integer not null default 4 check (picnic_included_guests between 1 and 100),
  picnic_extra_guest_cents integer not null default 1000 check (picnic_extra_guest_cents >= 0),
  picnic_max_guests integer not null default 6 check (picnic_max_guests between 1 and 100),
  addon_active boolean not null default true,
  addon_price_cents integer not null default 1000 check (addon_price_cents >= 0),
  updated_at timestamptz not null default now(),
  check (picnic_max_guests >= picnic_included_guests)
);

create table public.rbap_subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  description text,
  instructor_name text,
  instructor_bio text,
  event_type_id uuid references public.booking_event_types(id) on delete set null,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.rbap_offerings (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.rbap_subjects(id) on delete cascade,
  format text not null check (length(btrim(format)) between 1 and 120),
  short_label text,
  price_cents integer not null check (price_cents >= 0),
  price_unit text not null default 'per student',
  sessions integer not null default 1 check (sessions between 1 and 52),
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index rbap_offerings_subject_idx on public.rbap_offerings (subject_id);

create table public.rbap_copy (
  key text primary key check (key ~ '^[a-z0-9_]+$'),
  label text not null,
  value text not null default '',
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

create table public.rbap_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('course', 'picnic')),
  offering_id uuid references public.rbap_offerings(id) on delete set null,
  event_type_id uuid references public.booking_event_types(id) on delete set null,
  offering_label text not null,
  name text not null check (length(btrim(name)) between 1 and 160),
  email text not null check (position('@' in email) > 1 and length(email) <= 254),
  party_size integer not null check (party_size between 1 and 100),
  picnic_addon boolean not null default false,
  preferred_starts timestamptz[] not null,
  quoted_total_cents integer,
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'declined')),
  booking_ids uuid[] not null default '{}',
  decided_at timestamptz
);
create index rbap_requests_created_idx on public.rbap_requests (created_at desc);
create index rbap_requests_email_idx on public.rbap_requests (email, created_at);

create trigger rbap_settings_set_updated_at before update on public.rbap_settings
  for each row execute function private.set_updated_at();
create trigger rbap_subjects_set_updated_at before update on public.rbap_subjects
  for each row execute function private.set_updated_at();
create trigger rbap_offerings_set_updated_at before update on public.rbap_offerings
  for each row execute function private.set_updated_at();
create trigger rbap_copy_set_updated_at before update on public.rbap_copy
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Security: public reads only what the page shows; admins edit everything.
-- ---------------------------------------------------------------------------
alter table public.rbap_settings enable row level security;
alter table public.rbap_subjects enable row level security;
alter table public.rbap_offerings enable row level security;
alter table public.rbap_copy enable row level security;
alter table public.rbap_requests enable row level security;

revoke all on public.rbap_settings, public.rbap_subjects, public.rbap_offerings, public.rbap_copy,
  public.rbap_requests from anon, authenticated, public;
grant all on public.rbap_settings, public.rbap_subjects, public.rbap_offerings, public.rbap_copy,
  public.rbap_requests to service_role;
grant select on public.rbap_settings, public.rbap_subjects, public.rbap_offerings, public.rbap_copy to anon;
grant select, update on public.rbap_settings to authenticated;
grant select, insert, update, delete on public.rbap_subjects, public.rbap_offerings to authenticated;
grant select, insert, update on public.rbap_copy to authenticated;
grant select, update on public.rbap_requests to authenticated;

create policy rbap_settings_public_select on public.rbap_settings for select to anon, authenticated using (true);
create policy rbap_settings_admin_update on public.rbap_settings for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy rbap_subjects_public_select on public.rbap_subjects for select to anon, authenticated
  using (active or (select private.is_admin()));
create policy rbap_subjects_admin_insert on public.rbap_subjects for insert to authenticated
  with check ((select private.is_admin()));
create policy rbap_subjects_admin_update on public.rbap_subjects for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy rbap_subjects_admin_delete on public.rbap_subjects for delete to authenticated
  using ((select private.is_admin()));

create policy rbap_offerings_public_select on public.rbap_offerings for select to anon, authenticated
  using (active or (select private.is_admin()));
create policy rbap_offerings_admin_insert on public.rbap_offerings for insert to authenticated
  with check ((select private.is_admin()));
create policy rbap_offerings_admin_update on public.rbap_offerings for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy rbap_offerings_admin_delete on public.rbap_offerings for delete to authenticated
  using ((select private.is_admin()));

create policy rbap_copy_public_select on public.rbap_copy for select to anon, authenticated using (true);
create policy rbap_copy_admin_insert on public.rbap_copy for insert to authenticated
  with check ((select private.is_admin()));
create policy rbap_copy_admin_update on public.rbap_copy for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy rbap_requests_admin_select on public.rbap_requests for select to authenticated
  using ((select private.is_admin()));
create policy rbap_requests_admin_update on public.rbap_requests for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------------------------------------------------------------------------
-- Day blocks with open/booked status
-- ---------------------------------------------------------------------------
create or replace function public.rbap_day_blocks(p_event_type_id uuid, p_from date, p_to date)
returns table (day date, start_at timestamptz, end_at timestamptz, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  et public.booking_event_types%rowtype;
  cfg public.rbap_settings%rowtype;
  rbap_types uuid[];
  tz text;
  today_local date;
  horizon date;
  earliest timestamptz;
  step_min integer;
  own_rules boolean;
  d date;
  w record;
  m integer;
  st_min integer;
  en_min integer;
  dur interval;
  s timestamptz;
  groups_on_day integer;
begin
  select * into cfg from public.rbap_settings c where c.id;
  rbap_types := array(select sj.event_type_id from public.rbap_subjects sj where sj.event_type_id is not null);
  if cfg.picnic_event_type_id is not null then
    rbap_types := rbap_types || cfg.picnic_event_type_id;
  end if;
  if p_event_type_id is null or not (p_event_type_id = any (rbap_types)) then
    return;
  end if;
  select * into et from public.booking_event_types t where t.id = p_event_type_id;
  if not found then
    return;
  end if;

  select bs.timezone into tz from public.booking_settings bs where bs.id;
  tz := coalesce(tz, 'America/New_York');
  today_local := (now() at time zone tz)::date;
  horizon := today_local + et.max_days_ahead;
  earliest := now() + make_interval(hours => et.min_notice_hours);
  step_min := coalesce(et.slot_interval_minutes, et.duration_minutes);
  dur := make_interval(mins => et.duration_minutes);
  own_rules := exists (select 1 from public.booking_availability_rules r where r.event_type_id = et.id);

  if p_from is null or p_to is null or p_to < p_from then
    return;
  end if;
  if p_to - p_from > 62 then
    p_to := p_from + 62;
  end if;

  for d in
    select g::date from generate_series(greatest(p_from, today_local), least(p_to, horizon), interval '1 day') g
  loop
    if exists (
      select 1 from public.booking_date_overrides o
      where o.date = d and o.closed and (o.event_type_id is null or o.event_type_id = et.id)
    ) then
      continue;
    end if;

    select count(*)::integer into groups_on_day
    from public.booking_bookings b
    where b.status = 'confirmed'
      and b.event_type_id = any (rbap_types)
      and (b.start_at at time zone tz)::date = d;

    for w in
      select o.start_time as st, o.end_time as en
      from public.booking_date_overrides o
      where o.date = d and not o.closed and o.event_type_id = et.id
      union all
      select o.start_time, o.end_time
      from public.booking_date_overrides o
      where o.date = d and not o.closed and o.event_type_id is null
        and not exists (
          select 1 from public.booking_date_overrides o2
          where o2.date = d and not o2.closed and o2.event_type_id = et.id
        )
      union all
      select r.start_time, r.end_time
      from public.booking_availability_rules r
      where r.weekday = extract(dow from d)::int
        and ((own_rules and r.event_type_id = et.id) or (not own_rules and r.event_type_id is null))
        and not exists (
          select 1 from public.booking_date_overrides o3
          where o3.date = d and not o3.closed and (o3.event_type_id is null or o3.event_type_id = et.id)
        )
      order by 1
    loop
      st_min := (extract(epoch from w.st) / 60)::int;
      en_min := (extract(epoch from w.en) / 60)::int;
      m := st_min;
      while m + et.duration_minutes <= en_min loop
        s := (d::timestamp + make_interval(mins => m)) at time zone tz;
        if s >= earliest then
          day := d;
          start_at := s;
          end_at := s + dur;
          status := case
            when cfg.max_groups_per_day is not null and groups_on_day >= cfg.max_groups_per_day then 'booked'
            when exists (
              select 1 from public.booking_bookings b2
              where b2.status = 'confirmed'
                and tstzrange(b2.start_at, b2.end_at) && tstzrange(s, s + dur)
            ) then 'booked'
            else 'open'
          end;
          return next;
        end if;
        m := m + step_min;
      end loop;
    end loop;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Public: save a request. Every preferred time must be an open block.
-- p = { kind: course|picnic, offering_id, name, email, party_size, picnic_addon, preferred_starts: [iso] }
-- ---------------------------------------------------------------------------
create or replace function public.rbap_request_create(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  cfg public.rbap_settings%rowtype;
  v_kind text := p ->> 'kind';
  v_off public.rbap_offerings%rowtype;
  v_sub public.rbap_subjects%rowtype;
  v_et uuid;
  v_label text;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_party integer;
  v_addon boolean := coalesce((p ->> 'picnic_addon')::boolean, false);
  v_starts timestamptz[];
  v_total integer;
  v_id uuid;
  v_tz text;
  s timestamptz;
begin
  select * into cfg from public.rbap_settings c where c.id;
  select bs.timezone into v_tz from public.booking_settings bs where bs.id;
  v_tz := coalesce(v_tz, 'America/New_York');

  if length(v_name) not between 1 and 160 then raise exception 'rbap:name'; end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or length(v_email) > 254 then
    raise exception 'rbap:email';
  end if;
  begin
    v_party := (p ->> 'party_size')::integer;
  exception when others then
    raise exception 'rbap:party';
  end;
  begin
    select array_agg(distinct x::timestamptz) into v_starts
    from jsonb_array_elements_text(coalesce(p -> 'preferred_starts', '[]'::jsonb)) x;
  exception when others then
    raise exception 'rbap:times';
  end;
  if v_starts is null or cardinality(v_starts) not between 1 and 12 then raise exception 'rbap:times'; end if;
  if (select count(*) from public.rbap_requests r
      where r.email = v_email and r.created_at > now() - interval '1 day') >= 5 then
    raise exception 'rbap:limit';
  end if;

  if v_kind = 'course' then
    begin
      select * into v_off from public.rbap_offerings o where o.id = (p ->> 'offering_id')::uuid and o.active;
    exception when others then
      raise exception 'rbap:offering';
    end;
    if not found then raise exception 'rbap:offering'; end if;
    select * into v_sub from public.rbap_subjects sj where sj.id = v_off.subject_id and sj.active;
    if not found or v_sub.event_type_id is null then raise exception 'rbap:offering'; end if;
    if v_party is null or v_party not between 1 and cfg.max_students then raise exception 'rbap:party'; end if;
    v_addon := v_addon and cfg.addon_active and cfg.picnic_active;
    v_et := v_sub.event_type_id;
    v_label := v_sub.name || ' · ' || v_off.format;
    v_total := v_off.price_cents * v_party + case when v_addon then cfg.addon_price_cents else 0 end;
  elsif v_kind = 'picnic' then
    if not cfg.picnic_active or cfg.picnic_event_type_id is null then raise exception 'rbap:offering'; end if;
    if v_party is null or v_party not between 1 and cfg.picnic_max_guests then raise exception 'rbap:party'; end if;
    v_et := cfg.picnic_event_type_id;
    v_label := coalesce(nullif((select cp.value from public.rbap_copy cp where cp.key = 'picnic_heading'), ''), 'Private Picnic on the Farm');
    v_addon := false;
    v_total := cfg.picnic_base_cents + greatest(0, v_party - cfg.picnic_included_guests) * cfg.picnic_extra_guest_cents;
  else
    raise exception 'rbap:offering';
  end if;

  foreach s in array v_starts loop
    if not exists (
      select 1 from public.rbap_day_blocks(v_et, (s at time zone v_tz)::date, (s at time zone v_tz)::date) b
      where b.start_at = s and b.status = 'open'
    ) then
      raise exception 'rbap:slot';
    end if;
  end loop;

  insert into public.rbap_requests (kind, offering_id, event_type_id, offering_label, name, email, party_size,
    picnic_addon, preferred_starts, quoted_total_cents)
  values (v_kind, v_off.id, v_et, v_label, v_name, v_email, v_party, v_addon, v_starts, v_total)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: confirm a request at the chosen start times. Creates confirmed bookings, which
-- mark the day "Booked" on the website. With the picnic add-on, the first session is
-- extended through the picnic (one group, one booking).
-- ---------------------------------------------------------------------------
create or replace function public.rbap_request_confirm(p_request_id uuid, p_starts timestamptz[])
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.rbap_requests%rowtype;
  et public.booking_event_types%rowtype;
  cfg public.rbap_settings%rowtype;
  picnic_minutes integer := 0;
  s timestamptz;
  e timestamptz;
  ids uuid[] := '{}';
  new_id uuid;
  first_one boolean := true;
begin
  if not (select private.is_admin()) then raise exception 'rbap:forbidden'; end if;
  if p_starts is null or cardinality(p_starts) = 0 then raise exception 'rbap:times'; end if;
  select * into r from public.rbap_requests q where q.id = p_request_id for update;
  if not found then raise exception 'rbap:missing'; end if;
  if r.status <> 'requested' then raise exception 'rbap:decided'; end if;
  select * into et from public.booking_event_types t where t.id = r.event_type_id;
  if not found then raise exception 'rbap:offering'; end if;
  select * into cfg from public.rbap_settings c where c.id;
  if r.picnic_addon and cfg.picnic_event_type_id is not null then
    select t.duration_minutes into picnic_minutes from public.booking_event_types t where t.id = cfg.picnic_event_type_id;
  end if;

  perform pg_advisory_xact_lock(hashtext('booking_all_types'));

  for s in select unnest(p_starts) order by 1 loop
    e := s + make_interval(mins => et.duration_minutes);
    if first_one and r.picnic_addon then
      e := e + make_interval(mins => coalesce(picnic_minutes, 0));
    end if;
    if exists (
      select 1 from public.booking_bookings b
      where b.status = 'confirmed' and tstzrange(b.start_at, b.end_at) && tstzrange(s, e)
    ) then
      raise exception 'rbap:conflict';
    end if;
    insert into public.booking_bookings (event_type_id, start_at, end_at, status, name, email, party_size,
      notes, manage_token_hash, reminder_sent_at)
    values (r.event_type_id, s, e, 'confirmed', r.name, r.email, r.party_size,
      left('Website request: ' || r.offering_label || case when r.picnic_addon and first_one then ' + picnic add-on' else '' end, 2000),
      md5(gen_random_uuid()::text || clock_timestamp()::text), now())
    returning id into new_id;
    ids := ids || new_id;
    first_one := false;
  end loop;

  update public.rbap_requests set status = 'confirmed', booking_ids = ids, decided_at = now() where id = r.id;
  return ids;
end;
$$;

revoke all on function public.rbap_day_blocks(uuid, date, date) from public;
revoke all on function public.rbap_request_create(jsonb) from public;
revoke all on function public.rbap_request_confirm(uuid, timestamptz[]) from public, anon;
grant execute on function public.rbap_day_blocks(uuid, date, date) to anon, authenticated, service_role;
grant execute on function public.rbap_request_create(jsonb) to anon, authenticated, service_role;
grant execute on function public.rbap_request_confirm(uuid, timestamptz[]) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Seed: picnic booking type, hours, settings, catalog, wording
-- ---------------------------------------------------------------------------
insert into public.booking_event_types (name, slug, description, duration_minutes, min_notice_hours,
  max_days_ahead, max_party_size, capacity_per_slot, active, sort_order)
values ('Private Picnic on the Farm', 'rbap-private-picnic',
  'Private reservation for one family or group. Requested through the Roots, Boots & Animal Poops page.',
  90, 24, 60, 6, 1, false, 900)
on conflict (slug) do nothing;

insert into public.rbap_settings (id, max_groups_per_day, picnic_event_type_id)
select true, 1, t.id from public.booking_event_types t where t.slug = 'rbap-private-picnic';

-- Class types: 2-hour sessions.
update public.booking_event_types
   set duration_minutes = 120, slot_interval_minutes = null, buffer_before_minutes = 0, buffer_after_minutes = 0,
       updated_at = now()
 where slug in ('rbap-animal-care-intro', 'rbap-growing-food-intro', 'rbap-natural-systems-intro',
                'rbap-farm-to-table-intro', 'rbap-hydroponics-intro', 'rbap-aquaponics-intro');

-- Replace only the RBAP types' own hours.
delete from public.booking_availability_rules r
 using public.booking_event_types t
 where r.event_type_id = t.id
   and t.slug in ('rbap-animal-care-intro', 'rbap-growing-food-intro', 'rbap-natural-systems-intro',
                  'rbap-farm-to-table-intro', 'rbap-hydroponics-intro', 'rbap-aquaponics-intro',
                  'rbap-private-picnic');

insert into public.booking_availability_rules (event_type_id, weekday, start_time, end_time)
select t.id, wd, v.st, v.en
from public.booking_event_types t
cross join generate_series(1, 5) wd
cross join (values ('10:00'::time, '12:00'::time), ('13:30'::time, '15:30'::time)) v(st, en)
where t.slug in ('rbap-animal-care-intro', 'rbap-growing-food-intro', 'rbap-natural-systems-intro',
                 'rbap-farm-to-table-intro', 'rbap-hydroponics-intro', 'rbap-aquaponics-intro');

insert into public.booking_availability_rules (event_type_id, weekday, start_time, end_time)
select t.id, wd, '12:00'::time, '13:30'::time
from public.booking_event_types t
cross join generate_series(0, 6) wd
where t.slug = 'rbap-private-picnic';

-- Subjects (text copied from the live page, 2026-12-09).
insert into public.rbap_subjects (name, description, instructor_name, instructor_bio, event_type_id, sort_order)
select v.name, v.description, 'Brooklyn Ritchie', v.bio, t.id, v.sort_order
from (values
  (10, 'Animal Care & Husbandry', 'rbap-animal-care-intro',
   'Animal biology, handling, behavior, care, feeding/watering, natural nutrition, rotational grazing and animals'' role regenerating land.',
   $bio$Brooklyn's experience in animal care began approximately 22 years ago at Safe Harbor Animal Sanctuary & Hospital in Jupiter, Florida, where she managed operations involving animal rescue, boarding, and veterinary care. The nonprofit facility cared for animals in need, and her work brought her into contact with dogs, cats, rabbits, ferrets, and other rescued animals.

That early experience established a lasting interest in animal welfare, responsible care, and the operational demands of caring for animals with different needs. Since 2023, she has extended that experience into hands-on agricultural work at Rebel Ranch, raising and caring for pigs, rabbits, chickens, and ducks and developing practical feeding, habitat, and foraging systems.

Brooklyn's instruction combines experience in rescue operations with everyday livestock management to explore animal behavior, nutrition, responsible handling, appropriate habitats, and the relationship between animal care and natural systems.$bio$),
  (20, 'Growing Food: Soil, Seeds & Plants', 'rbap-growing-food-intro',
   'Plant growth, soil types, seeds, germination, gardening methods, food production.',
   $bio$Brooklyn's experience growing food began during the COVID-19 pandemic, when concerns about food availability led her family to develop their own growing practices.

That experience grew into Permaculture Queen, an educational platform through which she shared gardening knowledge and actively helped others cultivate food, establish pollinator habitats, and understand practical approaches to sustainable growing.

She also helped initiate a garden program at Thelma B. Pittman Preschool, connecting food cultivation with early childhood learning and on-site food preparation.

Today, she continues applying these principles at Rebel Ranch through gardening, food production, and soil improvement.$bio$),
  (30, 'Soil, Water & Natural Systems', 'rbap-natural-systems-intro',
   'Worm farming, rabbit/pig/chicken manure fertilizer, soil improvement and regeneration, rotational grazing, soil investigations, water observations, resource stewardship.',
   $bio$Brooklyn combines practical agricultural experience with a professional background in systems engineering, scientific problem-solving, and continuous improvement.

At Rebel Ranch, her work includes soil improvement, livestock-based nutrient cycles, worm farming, natural resource management, and developing feeding and grazing practices that support the land.

Her earlier educational work through Permaculture Queen and Thelma B. Pittman Preschool also connects growing food with an understanding of soil, plants, and ecological relationships.

Brooklyn approaches natural systems through observation and investigation, helping students understand how soil, water, animals, and plants influence one another.$bio$),
  (40, 'Farm to Table', 'rbap-farm-to-table-intro',
   'How animal care, gardening and soil regeneration connect to food production, including discussion of responsible livestock processing.',
   $bio$Brooklyn's background in food production and agricultural education developed through her family's efforts to grow food during the COVID-19 pandemic, her educational outreach through Permaculture Queen, and her subsequent hands-on agricultural work at Rebel Ranch.

At Thelma B. Pittman Preschool, she helped initiate a gardening program that connected food cultivation with learning and an existing on-site kitchen where meals were prepared.

Her agricultural experience also includes raising livestock and developing systems that support food production.

Brooklyn brings these experiences together to help students understand the connections among animal care, gardening, soil fertility, responsible food production, and the journey from farm to table.$bio$),
  (50, 'Hydroponics', 'rbap-hydroponics-intro',
   'Soilless growing, system design, nutrients, chemistry, circulation, assembly and monitoring.',
   $bio$Brooklyn's practical experience with hydroponics began during the COVID-19 pandemic and continued through her Permaculture Queen educational work and ongoing agricultural programs at Rebel Ranch Ministries. Her work connects soilless food cultivation with resource management and the design, operation, and observation of growing systems.

She also brings a technical foundation developed through electronics studies and work on complex systems at Lockheed Martin and Johnson & Johnson, alongside experience teaching others to grow food and develop practical agricultural skills.

Brooklyn's instruction connects plant nutrition, nutrient solutions, water circulation, system assembly, monitoring, and troubleshooting with practical understanding of how hydroponic systems function.$bio$),
  (60, 'Aquaponics', 'rbap-aquaponics-intro',
   'Aquatic nutrient cycles, biofiltration, fish/plant biology, system assembly, take-home equipment; live fish excluded and supplied separately by family.',
   $bio$Brooklyn's experience with aquaponics began during the COVID-19 pandemic and continued through Permaculture Queen and the agricultural work of Rebel Ranch Ministries. Her approach combines practical growing experience with an understanding of how biological and mechanical systems operate together.

Her professional background includes electronics, technical systems, systems engineering, and process improvement at Lockheed Martin and Johnson & Johnson. She has also developed practical educational programs focused on growing food and understanding natural systems.

In aquaponics instruction, Brooklyn connects fish and plant biology, nutrient cycling, biofiltration, water circulation, system design, and monitoring to the operation of an integrated food-growing system.$bio$)
) as v(sort_order, name, slug, description, bio)
left join public.booking_event_types t on t.slug = v.slug;

insert into public.rbap_offerings (subject_id, format, short_label, price_cents, sessions, sort_order)
select sj.id, f.format, f.short_label, f.price, f.sessions, f.sort_order
from public.rbap_subjects sj
join (values
  ('Animal Care & Husbandry', 'Introductory workshop', 'Intro workshop', 7500, 1, 10),
  ('Animal Care & Husbandry', 'Four-session course', 'Four sessions', 25000, 4, 20),
  ('Growing Food: Soil, Seeds & Plants', 'Introductory workshop', 'Intro workshop', 7500, 1, 10),
  ('Growing Food: Soil, Seeds & Plants', 'Four-session course', 'Four sessions', 25000, 4, 20),
  ('Soil, Water & Natural Systems', 'Introductory workshop', 'Intro workshop', 7500, 1, 10),
  ('Soil, Water & Natural Systems', 'Four-session course', 'Four sessions', 25000, 4, 20),
  ('Farm to Table', 'Introductory workshop', 'Intro workshop', 7500, 1, 10),
  ('Farm to Table', 'Four-session course', 'Four sessions', 25000, 4, 20),
  ('Hydroponics', 'Introductory workshop', 'Intro workshop', 17500, 1, 10),
  ('Hydroponics', 'Four-session course', 'Four sessions', 35000, 4, 20),
  ('Aquaponics', 'Introductory workshop', 'Intro workshop', 22500, 1, 10),
  ('Aquaponics', 'Four-session course', 'Four sessions', 40000, 4, 20)
) as f(subject, format, short_label, price, sessions, sort_order) on f.subject = sj.name;

insert into public.rbap_copy (key, label, value, sort_order) values
  ('enroll_heading', 'Enrollment: heading', 'Request Enrollment', 10),
  ('enroll_small_groups', 'Enrollment: small groups line', 'Small groups for undivided attention, real education, and hands-on learning. Weekends are reserved for Private Picnic on the Farm.', 20),
  ('enroll_intro', 'Enrollment: group size note', 'We limit groups to four students so everyone gets hands-on practice and individual guidance. Larger families and groups can request an accommodation.', 30),
  ('session_length', 'Enrollment: session length', 'Each session is about 2 hours.', 40),
  ('enroll_calendar_heading', 'Enrollment: calendar heading', 'Choose preferred dates and times', 50),
  ('accommodation_note', 'Enrollment: accommodation note (a "contact us" link follows it)', 'Groups are limited to four students. For a larger family or group,', 60),
  ('accommodation_link', 'Enrollment: accommodation link text', 'contact us to request an accommodation', 70),
  ('enroll_process', 'Enrollment: what happens next', 'Select your preferred dates and times. We’ll review availability and email you the proposed date or, for a four-session course, all four dates. Once you agree to the schedule, we’ll send your PayPal link. Your spot is reserved once we receive payment.', 80),
  ('enroll_button', 'Enrollment: send button', 'Send enrollment request', 90),
  ('addon_label', 'Class picnic add-on: checkbox text (price is added automatically)', 'Stay for a Private Picnic on the Farm after class (12:00–1:30). Bring a picnic basket and a blanket!', 100),
  ('tuition_heading', 'Tuition dialog: heading', 'Tuition & Fee Schedule', 110),
  ('tuition_note', 'Tuition dialog: note above prices', 'Per student. Materials included.', 120),
  ('tuition_footnote', 'Tuition dialog: note below prices', 'Aquaponics excludes live fish.', 130),
  ('courses_heading', 'Course descriptions dialog: heading', 'Course Descriptions', 140),
  ('bios_heading', 'Instructor bios dialog: heading', 'Instructor Bios', 150),
  ('learn_card_heading', 'Learn With Us card: heading', 'Learn With Us', 160),
  ('learn_card_text', 'Learn With Us card: text', 'Explore our workshops and four-session courses.', 170),
  ('learn_card_button', 'Learn With Us card: button', 'Request Enrollment', 180),
  ('picnic_card_heading', 'Picnic card: heading', 'Private Picnic on the Farm', 200),
  ('picnic_card_text', 'Picnic card: text', 'Have the farm to yourselves. Bring a basket and a blanket, meet the animals, and relax.', 210),
  ('picnic_card_button', 'Picnic card: button', 'Reserve a Picnic', 220),
  ('picnic_heading', 'Picnic dialog: heading', 'Private Picnic on the Farm', 230),
  ('picnic_body', 'Picnic dialog: description', 'Pack your basket, grab a blanket, and have Rebel Ranch to yourselves. One family per reservation, with no crowds and no strangers. We’ll introduce you to the animals (yes, our pigs race the ATVs), then you can settle in by the pond or stretch out in a hammock under the trees.', 240),
  ('picnic_occasions', 'Picnic dialog: occasions', 'Perfect for small birthdays, date picnics, family photos, grandparent days, and homeschool friends meeting up on the weekend.', 250),
  ('picnic_snacks', 'Picnic dialog: feed and snacks', 'Animal feed and snacks are available for purchase, or bring your own. Your choice.', 260),
  ('picnic_limited', 'Picnic dialog: limited availability', 'Limited reservations. Weekends are picnic-only, with one private reservation each weekend day.', 270),
  ('picnic_calendar_heading', 'Picnic dialog: calendar heading', 'Choose preferred dates', 280),
  ('picnic_process', 'Picnic dialog: what happens next', 'We’ll confirm your date by email and send your PayPal link. Your reservation is held once we receive payment.', 290),
  ('picnic_button', 'Picnic dialog: send button', 'Request a picnic reservation', 300);
