-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
-- Owner-approved 2026-12-10:
--   1. A request HOLDS its date(s) right away. Each request creates real booking rows (notes start
--      with "HOLD"), so the date shows Booked on the website and no other booking type can take it.
--      Confirm keeps them (and can move/add dates); Decline cancels them, which frees the date.
--      Families pick exactly the number of sessions they are buying (1 for a workshop or picnic,
--      4 for a four-session course).
--   2. Automatic family emails ("we received your request — your date is held", "you're confirmed",
--      "we couldn't make that date work"), sent by the rbap-notify Edge Function. Wording is editable
--      in RBAP Page Wording.
--   3. Cash on the day (trust and confirm): RBAP class types no longer require payment, so the
--      hourly unpaid auto-cancel job (booking_cancel_unpaid, 24 h) never cancels an RBAP booking.

update public.booking_event_types set payment_required = false, updated_at = now()
 where slug in ('rbap-animal-care-intro', 'rbap-growing-food-intro', 'rbap-natural-systems-intro',
                'rbap-farm-to-table-intro', 'rbap-hydroponics-intro', 'rbap-aquaponics-intro',
                'rbap-private-picnic');

alter table public.rbap_requests add column received_email_at timestamptz;
alter table public.rbap_requests add column decision_email_at timestamptz;

-- ---------------------------------------------------------------------------
-- Public: save a request and hold its date(s).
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
  v_et public.booking_event_types%rowtype;
  v_label text;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_party integer;
  v_addon boolean := coalesce((p ->> 'picnic_addon')::boolean, false);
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
  else
    raise exception 'rbap:offering';
  end if;
  if cardinality(v_starts) <> v_need then raise exception 'rbap:count'; end if;

  -- One request at a time across every booking type, so two families can never hold the same time.
  perform pg_advisory_xact_lock(hashtext('booking_all_types'));

  insert into public.rbap_requests (kind, offering_id, event_type_id, offering_label, name, email, party_size,
    picnic_addon, preferred_starts, quoted_total_cents)
  values (v_kind, v_off.id, v_et.id, v_label, v_name, v_email, v_party, v_addon, v_starts, v_total)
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
        || case when v_this_addon then ' + picnic add-on' else '' end, 2000),
      md5(gen_random_uuid()::text || clock_timestamp()::text), now())
    returning id into new_id;
    ids := ids || new_id;
  end loop;

  update public.rbap_requests set booking_ids = ids where id = v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: confirm. Keeps the held dates that are ticked, releases the others, and adds any new
-- dates the owner typed in (each new date must not overlap another booking).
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
  s timestamptz;
  e timestamptz;
  keep uuid[] := '{}';
  new_id uuid;
  held record;
begin
  if not (select private.is_admin()) then raise exception 'rbap:forbidden'; end if;
  if p_starts is null or cardinality(p_starts) = 0 then raise exception 'rbap:times'; end if;
  perform pg_advisory_xact_lock(hashtext('booking_all_types'));
  select * into r from public.rbap_requests q where q.id = p_request_id for update;
  if not found then raise exception 'rbap:missing'; end if;
  if r.status <> 'requested' then raise exception 'rbap:decided'; end if;
  select * into et from public.booking_event_types t where t.id = r.event_type_id;
  if not found then raise exception 'rbap:offering'; end if;

  -- Release held dates that were not ticked.
  update public.booking_bookings
     set status = 'cancelled', cancelled_at = now(), cancelled_by = 'admin'
   where id = any (r.booking_ids) and status = 'confirmed' and not (start_at = any (p_starts));

  for s in select distinct unnest(p_starts) order by 1 loop
    select b.id into held from public.booking_bookings b
     where b.id = any (r.booking_ids) and b.status = 'confirmed' and b.start_at = s;
    if found then
      update public.booking_bookings
         set notes = replace(notes, 'HOLD (website request, waiting for your confirmation): ', 'Website request (confirmed): ')
       where id = held.id;
      keep := keep || held.id;
    else
      e := s + make_interval(mins => et.duration_minutes);
      if exists (
        select 1 from public.booking_bookings b
        where b.status = 'confirmed' and tstzrange(b.start_at, b.end_at) && tstzrange(s, e)
      ) then
        raise exception 'rbap:conflict';
      end if;
      insert into public.booking_bookings (event_type_id, start_at, end_at, status, name, email, party_size,
        notes, manage_token_hash, reminder_sent_at)
      values (r.event_type_id, s, e, 'confirmed', r.name, r.email, r.party_size,
        left('Website request (confirmed): ' || r.offering_label, 2000),
        md5(gen_random_uuid()::text || clock_timestamp()::text), now())
      returning id into new_id;
      keep := keep || new_id;
    end if;
  end loop;

  update public.rbap_requests set status = 'confirmed', booking_ids = keep, decided_at = now() where id = r.id;
  return keep;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: decline. Releases every held date.
-- ---------------------------------------------------------------------------
create or replace function public.rbap_request_decline(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.rbap_requests%rowtype;
begin
  if not (select private.is_admin()) then raise exception 'rbap:forbidden'; end if;
  select * into r from public.rbap_requests q where q.id = p_request_id for update;
  if not found then raise exception 'rbap:missing'; end if;
  if r.status <> 'requested' then raise exception 'rbap:decided'; end if;
  update public.booking_bookings
     set status = 'cancelled', cancelled_at = now(), cancelled_by = 'admin'
   where id = any (r.booking_ids) and status = 'confirmed';
  update public.rbap_requests set status = 'declined', decided_at = now() where id = r.id;
end;
$$;

revoke all on function public.rbap_request_decline(uuid) from public, anon;
grant execute on function public.rbap_request_decline(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Wording for the new steps and the family emails ({name}, {email} are filled in automatically).
-- ---------------------------------------------------------------------------
update public.rbap_copy
   set value = 'Pick your date, or all four dates for a four-session course. Your dates are held for you right away, and we’ll email you to confirm. Pay by PayPal or cash on the day.'
 where key = 'enroll_process'
   and value in ('Select your preferred dates and times. We’ll review availability and email you the proposed date or, for a four-session course, all four dates. Once you agree to the schedule, we’ll confirm your spot. Pay by PayPal or cash on the day.',
                 'Select your preferred dates and times. We’ll review availability and email you the proposed date or, for a four-session course, all four dates. Once you agree to the schedule, we’ll send your PayPal link. Your spot is reserved once we receive payment.');
update public.rbap_copy
   set value = 'Your date is held for you right away, and we’ll email you to confirm. Pay by PayPal or cash on the day.'
 where key = 'picnic_process'
   and value in ('We’ll confirm your date by email. Pay by PayPal or cash on the day.',
                 'We’ll confirm your date by email and send your PayPal link. Your reservation is held once we receive payment.');
update public.rbap_copy set value = 'Choose your date and time' where key = 'enroll_calendar_heading' and value = 'Choose preferred dates and times';
update public.rbap_copy set value = 'Choose your date' where key = 'picnic_calendar_heading' and value = 'Choose preferred dates';

insert into public.rbap_copy (key, label, value, sort_order) values
  ('done_heading', 'After sending: confirmation heading', 'Request received. Your date is held!', 95),
  ('done_text', 'After sending: confirmation message ({email} is filled in)', 'We’ve held your date and sent a copy to {email}. We’ll email you shortly to confirm.', 96),
  ('email_location', 'Emails: location line (only in the "you’re confirmed" email)', 'Location: 6159 SE 85th Loop, Trenton, FL 32693', 400),
  ('email_payment', 'Emails: payment line', 'Pay by PayPal or cash on the day.', 401),
  ('email_signoff', 'Emails: sign-off', 'See you at the ranch! Rebel Ranch Ministries', 402),
  ('email_received_subject', 'Email to family when they send a request: subject', 'We received your request (your date is held)', 410),
  ('email_received_text', 'Email to family when they send a request: message', 'Thank you, {name}! We received your request and your date is held for you while we confirm. We’ll email you shortly.', 411),
  ('email_confirmed_subject', 'Email to family when you confirm: subject', 'You’re confirmed at Rebel Ranch', 420),
  ('email_confirmed_text', 'Email to family when you confirm: message', 'Great news, {name}! You’re confirmed. Here are your details:', 421),
  ('email_declined_subject', 'Email to family when you decline: subject', 'About your Rebel Ranch request', 430),
  ('email_declined_text', 'Email to family when you decline: message', 'Thank you for your request, {name}. Unfortunately we can’t make the date below work. Please choose another date that suits you:', 431)
on conflict (key) do nothing;
