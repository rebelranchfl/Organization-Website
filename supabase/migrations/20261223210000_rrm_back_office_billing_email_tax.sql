-- RRM back office billing: email log, taxable items, and live website prices for everything offered.
-- AI-Agent: Claude (claude-opus-5-6) · Session: Zoho receipts and back office invoices (2026-12-23)
-- Owner direction 2026-12-23: email invoices and receipts, optional adjustable sales tax, and program
-- choices that always follow what is offered on the website.

alter table rrm_operations.billing_items add column if not exists taxable boolean not null default false;
update rrm_operations.billing_items set taxable = true
 where source = 'zoho' and category in ('Animal supplies','Buckets and kits','Fencing','Garden and greenhouse','Water gear');
-- Picnic prices now come live from Picnic & Groups settings, so the copied rows leave the list.
update rrm_operations.billing_items set active = false, updated_at = now()
 where source = 'zoho' and category = 'Picnics' and active;

alter table rrm_operations.billing_documents add column if not exists emails jsonb not null default '[]'::jsonb
  check (jsonb_typeof(emails) = 'array');

create or replace function public.rrm_bo_billing_items()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.rbap_settings; p jsonb;
begin
  perform rrm_operations.billing_require_admin();
  select * into s from public.rbap_settings where id;
  p := coalesce((select jsonb_agg(jsonb_build_object(
        'key', 'offering:' || o.id, 'name', coalesce(o.title, b.name || ' - ' || o.format), 'detail', o.invoice_wording,
        'price_cents', o.price_cents, 'per', o.price_unit, 'taxable', false) order by b.sort_order nulls last, o.sort_order)
      from public.rbap_offerings o left join public.rbap_subjects b on b.id = o.subject_id
      where o.active and coalesce(b.active, true)), '[]'::jsonb)
    || coalesce((select jsonb_agg(jsonb_build_object(
        'key', 'trip:' || t.id, 'name', t.title, 'detail', t.invoice_wording,
        'price_cents', t.price_cents, 'per', t.price_unit, 'taxable', false) order by t.trip_date, t.sort_order)
      from public.rbap_field_trips t where t.published), '[]'::jsonb);
  if s.picnic_active then
    p := p || jsonb_build_array(
      jsonb_build_object('key','picnic:base','name','Private Picnic on the Farm','detail','Private reservation, up to ' || s.picnic_included_guests || ' guests','price_cents',s.picnic_base_cents,'per','per group','taxable',false),
      jsonb_build_object('key','picnic:guest','name','Private Picnic - Additional Guest','detail','Each guest beyond the ' || s.picnic_included_guests || ' included, up to ' || s.picnic_max_guests || ' guests total','price_cents',s.picnic_extra_guest_cents,'per','per guest','taxable',false));
    if s.pizza_active then
      p := p || jsonb_build_array(
        jsonb_build_object('key','pizza:cheese','name','Homemade Pizza - Cheese','detail',null,'price_cents',s.pizza_cheese_cents,'per','each','taxable',true),
        jsonb_build_object('key','pizza:pepperoni','name','Homemade Pizza - Pepperoni','detail',null,'price_cents',s.pizza_pepperoni_cents,'per','each','taxable',true));
    end if;
  end if;
  if s.addon_active then
    p := p || jsonb_build_array(jsonb_build_object('key','picnic:addon','name','Picnic Add-On After Class','detail','Private Picnic on the Farm after a morning class','price_cents',s.addon_price_cents,'per','per group','taxable',false));
  end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.category, i.name) from rrm_operations.billing_items i), '[]'::jsonb),
    'programs', p);
end $$;

drop function if exists public.rrm_bo_billing_item_save(uuid,text,text,text,bigint,boolean);
create or replace function public.rrm_bo_billing_item_save(
  p_id uuid, p_name text, p_detail text, p_category text, p_price_cents bigint, p_active boolean default true,
  p_taxable boolean default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare i rrm_operations.billing_items;
begin
  perform rrm_operations.billing_require_admin();
  if nullif(btrim(p_name), '') is null then raise exception 'Enter the item name'; end if;
  if nullif(btrim(p_category), '') is null then raise exception 'Choose or type a category'; end if;
  if p_price_cents is null or p_price_cents < 0 then raise exception 'Enter a price of zero or more'; end if;
  if exists (select 1 from rrm_operations.billing_items x
             where lower(btrim(x.name)) = lower(btrim(p_name)) and x.id is distinct from p_id) then
    raise exception 'You already have an item named "%". Edit that one, or use a different name', btrim(p_name);
  end if;
  if p_id is null then
    insert into rrm_operations.billing_items (name, detail, category, price_cents, active, taxable)
    values (btrim(p_name), nullif(btrim(p_detail), ''), btrim(p_category), p_price_cents, coalesce(p_active, true), coalesce(p_taxable, false))
    returning * into i;
  else
    update rrm_operations.billing_items set name = btrim(p_name), detail = nullif(btrim(p_detail), ''),
      category = btrim(p_category), price_cents = p_price_cents, active = coalesce(p_active, true),
      taxable = coalesce(p_taxable, taxable), updated_at = now()
    where id = p_id returning * into i;
    if not found then raise exception 'That item no longer exists'; end if;
  end if;
  return to_jsonb(i);
end $$;

-- Used by the billing-email Edge Function with the owner's own sign-in.
create or replace function public.rrm_bo_billing_email_check(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d rrm_operations.billing_documents;
begin
  perform rrm_operations.billing_require_admin();
  select * into d from rrm_operations.billing_documents where id = p_id;
  if not found then raise exception 'Save this document before emailing it'; end if;
  if d.voided_at is not null then raise exception 'This document is void and cannot be emailed'; end if;
  return jsonb_build_object('number', d.number, 'kind', d.kind);
end $$;

create or replace function public.rrm_bo_billing_email_log(p_id uuid, p_to text, p_status text, p_error text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d rrm_operations.billing_documents;
begin
  perform rrm_operations.billing_require_admin();
  if p_status is null or p_status not in ('sent','failed') then raise exception 'Unknown email status'; end if;
  update rrm_operations.billing_documents set emails = emails || jsonb_build_array(jsonb_build_object(
      'to', left(p_to, 320), 'status', p_status, 'at', now(), 'error', left(p_error, 500)))
    where id = p_id returning * into d;
  if not found then raise exception 'That document no longer exists'; end if;
  return to_jsonb(d);
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.rrm_bo_billing_items()',
    'public.rrm_bo_billing_item_save(uuid,text,text,text,bigint,boolean,boolean)',
    'public.rrm_bo_billing_email_check(uuid)', 'public.rrm_bo_billing_email_log(uuid,text,text,text)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
