-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
-- Owner-approved 2026-12-10: homemade pizza add-on for Private Picnic on the Farm.
--   * On/off switch (starts OFF), cheese $20, pepperoni $22, at most 2 pizzas per picnic,
--     orders only for picnics at least 24 hours away (dough is made ahead). All editable.
--   * The order is saved on the request, added to the quoted total, and noted on the held booking.

alter table public.rbap_settings add column pizza_active boolean not null default false;
alter table public.rbap_settings add column pizza_cheese_cents integer not null default 2000 check (pizza_cheese_cents >= 0);
alter table public.rbap_settings add column pizza_pepperoni_cents integer not null default 2200 check (pizza_pepperoni_cents >= 0);
alter table public.rbap_settings add column pizza_max integer not null default 2 check (pizza_max between 1 and 20);
alter table public.rbap_settings add column pizza_notice_hours integer not null default 24 check (pizza_notice_hours between 0 and 720);

alter table public.rbap_requests add column pizza_cheese integer not null default 0 check (pizza_cheese >= 0);
alter table public.rbap_requests add column pizza_pepperoni integer not null default 0 check (pizza_pepperoni >= 0);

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
  v_et public.booking_event_types%rowtype;
  v_label text;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_party integer;
  v_addon boolean := coalesce((p ->> 'picnic_addon')::boolean, false);
  v_cheese integer := 0;
  v_pep integer := 0;
  v_pizza_note text := '';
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
  else
    raise exception 'rbap:offering';
  end if;
  if cardinality(v_starts) <> v_need then raise exception 'rbap:count'; end if;
  if v_kind = 'course' and v_cheese + v_pep > 0 then raise exception 'rbap:pizza'; end if;
  if v_cheese + v_pep > 0 and v_starts[1] < now() + make_interval(hours => cfg.pizza_notice_hours) then
    raise exception 'rbap:pizza_notice';
  end if;

  -- One request at a time across every booking type, so two families can never hold the same time.
  perform pg_advisory_xact_lock(hashtext('booking_all_types'));

  insert into public.rbap_requests (kind, offering_id, event_type_id, offering_label, name, email, party_size,
    picnic_addon, preferred_starts, quoted_total_cents, pizza_cheese, pizza_pepperoni)
  values (v_kind, v_off.id, v_et.id, v_label, v_name, v_email, v_party, v_addon, v_starts, v_total, v_cheese, v_pep)
  returning id into v_id;

  foreach s in array v_starts loop
    -- Checked one by one after the previous hold is written, so two picks on one day are refused too.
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
$$;

insert into public.rbap_copy (key, label, value, sort_order) values
  ('pizza_heading', 'Picnic window: pizza heading', 'Add homemade pizza with fresh dough', 205),
  ('pizza_text', 'Picnic window: pizza sentence', 'Made fresh for your picnic. Order at least 1 day ahead, up to 2 pizzas.', 206),
  ('pizza_cheese_label', 'Picnic window: cheese pizza label', 'Cheese pizza', 207),
  ('pizza_pepperoni_label', 'Picnic window: pepperoni pizza label', 'Pepperoni pizza', 208),
  ('pizza_notice_note', 'Picnic window: shown when the date is too soon for pizza', 'Pizza needs at least 1 day’s notice. Pick a later date to add pizza.', 209)
on conflict (key) do nothing;
