-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
-- Owner decisions 2026-12-11:
--   1. Membership on every booking: a required box to join FFN as a free Member (embraces FFN's
--      faith) or Associate (no beliefs required), with the terms and Florida's agritourism WARNING
--      (s. 570.89). Accepted memberships are recorded in ffn_memberships (Membership and
--      Associate Policy: name, email, role, date joined, how joined, end date/reason).
--   2. Waitlist sign-ups are saved to the back office (rbap_waitlist), not only emailed.
--   3. Wording for the PayPal links in the "You're confirmed" email and the gift certificate link.

create table public.ffn_memberships (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text not null,
  role text not null check (role in ('member', 'associate')),
  joined_at timestamptz not null default now(),
  source text not null default 'website booking',
  terms_version text not null,
  last_request_id uuid,
  last_seen_at timestamptz not null default now(),
  ended_at timestamptz,
  end_reason text,
  notes text
);
alter table public.ffn_memberships enable row level security;
revoke all on public.ffn_memberships from anon, authenticated, public;
grant all on public.ffn_memberships to service_role;
grant select, insert, update, delete on public.ffn_memberships to authenticated;
create policy ffn_memberships_admin_all on public.ffn_memberships
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

alter table public.rbap_requests add column membership_role text check (membership_role in ('member', 'associate'));
alter table public.rbap_requests add column membership_accepted_at timestamptz;

create table public.rbap_waitlist (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('course', 'picnic')),
  name text not null check (length(name) between 1 and 160),
  email text not null check (length(email) between 3 and 254),
  wanted text not null check (length(wanted) between 1 and 500),
  offering_label text check (length(offering_label) <= 200),
  status text not null default 'open' check (status in ('open', 'handled')),
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
alter table public.rbap_waitlist enable row level security;
revoke all on public.rbap_waitlist from anon, authenticated, public;
grant all on public.rbap_waitlist to service_role;
grant select, update, delete on public.rbap_waitlist to authenticated;
create policy rbap_waitlist_admin_all on public.rbap_waitlist
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create or replace function public.rbap_waitlist_add(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_id uuid;
begin
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or length(v_email) > 254 then raise exception 'rbap:email'; end if;
  if (select count(*) from public.rbap_waitlist w where w.email = v_email and w.created_at > now() - interval '1 day') >= 5 then
    raise exception 'rbap:limit';
  end if;
  insert into public.rbap_waitlist (kind, name, email, wanted, offering_label)
  values (case when p ->> 'kind' = 'picnic' then 'picnic' else 'course' end,
          left(btrim(coalesce(p ->> 'name', '')), 160), v_email,
          left(btrim(coalesce(p ->> 'wanted', '')), 500), left(nullif(btrim(coalesce(p ->> 'offering_label', '')), ''), 200))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.rbap_waitlist_add(jsonb) from public;
grant execute on function public.rbap_waitlist_add(jsonb) to anon, authenticated, service_role;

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
  -- Membership (owner decision 2026-12-11): everyone who books joins as a free Member or Associate.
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
    picnic_addon, preferred_starts, quoted_total_cents, pizza_cheese, pizza_pepperoni, membership_role, membership_accepted_at)
  values (v_kind, v_off.id, v_et.id, v_label, v_name, v_email, v_party, v_addon, v_starts, v_total, v_cheese, v_pep, v_role, now())
  returning id into v_id;

  insert into public.ffn_memberships (email, name, role, source, terms_version, last_request_id)
  values (v_email, v_name, v_role, 'website booking', 'v1-2026-12-11', v_id)
  on conflict (email) do update
    set name = excluded.name, role = excluded.role, terms_version = excluded.terms_version,
        last_request_id = excluded.last_request_id, last_seen_at = now(), ended_at = null, end_reason = null;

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
  ('membership_heading', 'Booking windows: membership heading', 'Become part of the ranch', 90),
  ('membership_text', 'Booking windows: membership sentence', 'Everything we share on the farm is for our members and associates. Joining is free: no tithes, no dues, no beliefs required, and you keep any church or group you already belong to.', 91),
  ('membership_associate_label', 'Booking windows: Associate choice', 'Free Associate (part of the Rebel Ranch community)', 92),
  ('membership_member_label', 'Booking windows: Member choice', 'Member (I embrace FFN’s faith and practice)', 93),
  ('membership_check', 'Booking windows: membership tick box', 'I’m joining Faith, Family & Nature Church, Inc. as a free member or associate, for myself and the children I’m bringing, and I accept the terms below.', 94),
  ('membership_terms_summary', 'Booking windows: terms link', 'Read the membership terms and the Florida farm warning', 95),
  ('membership_terms', 'Booking windows: membership terms (one per line; the Florida WARNING is fixed by law and not edited here)', E'Joining is free. There are no tithes or dues, and you may belong to any other church or group.\nMembers and associates don’t vote in or govern FFN, and you can end your membership at any time.\nOn the farm, follow the staff’s instructions, stay with your children, and treat the animals, land and other people with care.\nYou’re joining for yourself and for the children you bring, as their parent or legal guardian.', 96),
  ('waitlist_done', 'Booking windows: waitlist thank-you', 'You’re on the waitlist. We’ll email you if that date opens up.', 311),
  ('gift_link_text', 'Picnic section: gift certificate link', 'Give it as a gift: Private Picnic gift certificates, $70 for up to 4 or $90 for up to 6', 22),
  ('gift_link_url', 'Picnic section: gift certificate PayPal address (https only)', 'https://www.paypal.com/ncp/payment/4XUTKP2356P8W', 22),
  ('email_paypal_label', 'Emails: PayPal line in the "you’re confirmed" email', 'Pay online with PayPal:', 403),
  ('email_paypal_picnic', 'Emails: PayPal address for picnics (https only)', 'https://www.paypal.com/ncp/payment/85HVWQASCQJJQ', 404),
  ('email_paypal_workshop', 'Emails: PayPal address for introductory workshops (https only)', 'https://www.paypal.com/ncp/payment/GZD4HFDYWA87W', 405),
  ('email_paypal_course', 'Emails: PayPal address for four-session courses (https only)', 'https://www.paypal.com/ncp/payment/VZCRBSKX9NGFU', 406),
  ('email_member_welcome', 'Emails: membership welcome line (in the "you’re confirmed" email)', 'Welcome to the Rebel Ranch community. Your free membership comes with every booking, and you’re always welcome back.', 407)
on conflict (key) do nothing;
