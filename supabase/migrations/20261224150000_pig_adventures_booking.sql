-- Pig Adventures booking (owner decisions 2026-12-23/24): one farm visit, cuddle and feed the pigs,
-- about 1 hour, 1 to 4 people, every day at 10:00 a.m.; $75 for one, $165 for up to 4 (2 to 4 people);
-- pig snack jars $5 each at booking or on site, refills $2 on site. Picnic removed for now (picnic_active off).
-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)

alter table public.rbap_settings
  add column if not exists visit_active boolean not null default false,
  add column if not exists visit_event_type_id uuid references public.booking_event_types(id),
  add column if not exists visit_one_cents integer not null default 7500 check (visit_one_cents >= 0),
  add column if not exists visit_group_cents integer not null default 16500 check (visit_group_cents >= 0),
  add column if not exists visit_max_people integer not null default 4 check (visit_max_people between 1 and 20),
  add column if not exists snack_jar_cents integer not null default 500 check (snack_jar_cents >= 0),
  add column if not exists snack_jar_refill_cents integer not null default 200 check (snack_jar_refill_cents >= 0),
  add column if not exists snack_jar_max integer not null default 8 check (snack_jar_max between 0 and 50);

alter table public.rbap_requests add column if not exists snack_jars integer not null default 0 check (snack_jars >= 0);
alter table public.rbap_requests drop constraint rbap_requests_kind_check;
alter table public.rbap_requests add constraint rbap_requests_kind_check check (kind = any (array['course','picnic','visit']));

-- The booking type stays off for the general Schedule a Time page (like the picnic type); the Experiences page books it through rbap_request_create.
with et as (
  insert into public.booking_event_types (name, slug, description, duration_minutes, slot_interval_minutes, buffer_before_minutes,
    buffer_after_minutes, min_notice_hours, max_days_ahead, max_party_size, capacity_per_slot, active, sort_order, payment_required)
  values ('Pig Adventures', 'pig-adventures', 'Cuddle and feed our pigs. About 1 hour, private, 1 to 4 people.', 60, 60, 0, 0, 24, 60, 4, 1, false, 890, false)
  returning id
), rules as (
  insert into public.booking_availability_rules (event_type_id, weekday, start_time, end_time)
  select et.id, d, '10:00', '11:00' from et, generate_series(0, 6) d
  returning event_type_id
)
update public.rbap_settings
   set visit_event_type_id = (select id from et), visit_active = true, picnic_active = false
 where id;

insert into public.rbap_copy (key, label, value, sort_order) values ('email_paypal_visit', 'Emails: PayPal address for Pig Adventures (https only)', '', 407) on conflict (key) do nothing;

CREATE OR REPLACE FUNCTION public.rbap_request_create(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cfg public.rbap_settings%rowtype;
  v_kind text := p ->> 'kind';
  v_off public.rbap_offerings%rowtype;
  v_sub public.rbap_subjects%rowtype;
  v_et public.booking_event_types%rowtype;
  v_label text;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_party integer;
  v_addon boolean := coalesce((p ->> 'picnic_addon')::boolean, false);
  v_cheese integer := 0;
  v_pep integer := 0;
  v_pizza_note text := '';
  v_jars integer := 0;
  v_role text := case when p ->> 'membership_role' = 'member' then 'member' else 'associate' end;
  v_starts timestamptz[];
  v_need integer;
  v_total integer;
  v_id uuid;
  v_tz text;
  v_picnic_minutes integer := 0;
  v_addon_used boolean := false;
  v_this_addon boolean := false;
  s timestamptz;
  e timestamptz;
  ids uuid[] := '{}';
  new_id uuid;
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
    select array_agg(distinct x::timestamptz order by x::timestamptz) into v_starts
    from jsonb_array_elements_text(coalesce(p -> 'preferred_starts', '[]'::jsonb)) x;
  exception when others then
    raise exception 'rbap:times';
  end;
  if v_starts is null then raise exception 'rbap:times'; end if;
  begin
    v_cheese := coalesce((p ->> 'pizza_cheese')::integer, 0);
    v_pep := coalesce((p ->> 'pizza_pepperoni')::integer, 0);
  exception when others then
    raise exception 'rbap:pizza';
  end;
  if v_cheese < 0 or v_pep < 0 then raise exception 'rbap:pizza'; end if;
  begin
    v_jars := coalesce((p ->> 'snack_jars')::integer, 0);
  exception when others then
    raise exception 'rbap:snacks';
  end;
  if v_jars < 0 or v_jars > coalesce(cfg.snack_jar_max, 0) then raise exception 'rbap:snacks'; end if;
  if coalesce(p ->> 'membership_accepted', 'false') <> 'true' then raise exception 'rbap:membership'; end if;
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
    select * into v_et from public.booking_event_types t where t.id = v_sub.event_type_id;
    v_need := v_off.sessions;
    v_addon := v_addon and cfg.addon_active and cfg.picnic_active;
    v_label := v_sub.name || ' · ' || v_off.format;
    v_total := v_off.price_cents * v_party + case when v_addon then cfg.addon_price_cents else 0 end;
    if v_addon and cfg.picnic_event_type_id is not null then
      select t.duration_minutes into v_picnic_minutes from public.booking_event_types t where t.id = cfg.picnic_event_type_id;
    end if;
  elsif v_kind = 'picnic' then
    if not cfg.picnic_active or cfg.picnic_event_type_id is null then raise exception 'rbap:offering'; end if;
    if v_party is null or v_party not between 1 and cfg.picnic_max_guests then raise exception 'rbap:party'; end if;
    select * into v_et from public.booking_event_types t where t.id = cfg.picnic_event_type_id;
    v_need := 1;
    v_addon := false;
    v_label := coalesce(nullif((select cp.value from public.rbap_copy cp where cp.key = 'picnic_heading'), ''), 'Private Picnic on the Farm');
    v_total := cfg.picnic_base_cents + greatest(0, v_party - cfg.picnic_included_guests) * cfg.picnic_extra_guest_cents;
    if v_cheese + v_pep > 0 then
      if not cfg.pizza_active or v_cheese + v_pep > cfg.pizza_max then raise exception 'rbap:pizza'; end if;
      v_total := v_total + v_cheese * cfg.pizza_cheese_cents + v_pep * cfg.pizza_pepperoni_cents;
      v_pizza_note := ' + pizza: ' || v_cheese || ' cheese, ' || v_pep || ' pepperoni';
    end if;
  elsif v_kind = 'visit' then
    -- Pig Adventures (owner decision 2026-12-24): $75 for one, $165 for 2 to 4; snack jars $5 each.
    if not cfg.visit_active or cfg.visit_event_type_id is null then raise exception 'rbap:offering'; end if;
    if v_party is null or v_party not between 1 and cfg.visit_max_people then raise exception 'rbap:party'; end if;
    select * into v_et from public.booking_event_types t where t.id = cfg.visit_event_type_id;
    v_need := 1;
    v_addon := false;
    v_label := 'Pig Adventures';
    v_total := case when v_party = 1 then cfg.visit_one_cents else cfg.visit_group_cents end + v_jars * cfg.snack_jar_cents;
    if v_jars > 0 then v_pizza_note := ' + snack jars: ' || v_jars; end if;
  else
    raise exception 'rbap:offering';
  end if;
  if v_kind <> 'visit' and v_jars > 0 then raise exception 'rbap:snacks'; end if;
  if cardinality(v_starts) <> v_need then raise exception 'rbap:count'; end if;
  if v_kind = 'course' and v_cheese + v_pep > 0 then raise exception 'rbap:pizza'; end if;
  if v_cheese + v_pep > 0 and v_starts[1] < now() + make_interval(hours => cfg.pizza_notice_hours) then
    raise exception 'rbap:pizza_notice';
  end if;

  perform pg_advisory_xact_lock(hashtext('booking_all_types'));

  insert into public.rbap_requests (kind, offering_id, event_type_id, offering_label, name, email, party_size,
    picnic_addon, preferred_starts, quoted_total_cents, pizza_cheese, pizza_pepperoni, snack_jars, membership_role, membership_accepted_at)
  values (v_kind, v_off.id, v_et.id, v_label, v_name, v_email, v_party, v_addon, v_starts, v_total, v_cheese, v_pep, v_jars, v_role, now())
  returning id into v_id;

  insert into public.ffn_memberships (email, name, role, source, terms_version, last_request_id)
  values (v_email, v_name, v_role, 'website booking', 'v1-2026-12-11', v_id)
  on conflict (email) do update
    set name = excluded.name, role = excluded.role, terms_version = excluded.terms_version,
        last_request_id = excluded.last_request_id, last_seen_at = now(), ended_at = null, end_reason = null;

  foreach s in array v_starts loop
    if not exists (
      select 1 from public.rbap_day_blocks(v_et.id, (s at time zone v_tz)::date, (s at time zone v_tz)::date) b
      where b.start_at = s and b.status = 'open'
    ) then
      raise exception 'rbap:slot';
    end if;
    e := s + make_interval(mins => v_et.duration_minutes);
    v_this_addon := false;
    if v_addon and not v_addon_used and extract(hour from (s at time zone v_tz)) < 12 then
      e := e + make_interval(mins => coalesce(v_picnic_minutes, 0));
      v_addon_used := true;
      v_this_addon := true;
    end if;
    insert into public.booking_bookings (event_type_id, start_at, end_at, status, name, email, party_size,
      notes, manage_token_hash, reminder_sent_at)
    values (v_et.id, s, e, 'confirmed', v_name, v_email, v_party,
      left('HOLD (website request, waiting for your confirmation): ' || v_label
        || case when v_this_addon then ' + picnic add-on' else '' end || v_pizza_note, 2000),
      md5(gen_random_uuid()::text || clock_timestamp()::text), now())
    returning id into new_id;
    ids := ids || new_id;
  end loop;

  update public.rbap_requests set booking_ids = ids where id = v_id;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rbap_day_blocks(p_event_type_id uuid, p_from date, p_to date)
 RETURNS TABLE(day date, start_at timestamp with time zone, end_at timestamp with time zone, status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if cfg.visit_event_type_id is not null then
    rbap_types := rbap_types || cfg.visit_event_type_id;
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
    if public.booking_is_holiday(d) or exists (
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
            when cfg.groups_limit_on and groups_on_day >= coalesce(case when extract(dow from d)::int in (0, 6) then cfg.max_groups_weekend else cfg.max_groups_weekday end, 1) then 'booked'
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
$function$;
