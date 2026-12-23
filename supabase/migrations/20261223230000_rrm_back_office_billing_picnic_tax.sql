-- RRM back office billing: picnics are taxable; potting mix size corrected.
-- AI-Agent: Claude (claude-opus-5-6) · Session: Zoho receipts and back office invoices (2026-12-23)
-- Owner direction 2026-12-23: plan on collecting and paying sales tax on picnics, extra guests and the picnic
-- add-on (matches rrm_operations.documents 37). Ranch experiences are paid visits too, so they
-- are taxable when switched on. Course tuition stays untaxed: not decided.
create or replace function public.rrm_bo_billing_items()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.rbap_settings; p jsonb;
begin
  perform rrm_operations.billing_require_admin();
  select * into s from public.rbap_settings where id;
  p := coalesce((select jsonb_agg(jsonb_build_object(
        'key', 'offering:' || o.id, 'name', coalesce(o.title, b.name || ' - ' || o.format), 'detail', o.invoice_wording,
        'price_cents', o.price_cents, 'per', o.price_unit, 'taxable', o.kind = 'experience') order by b.sort_order nulls last, o.sort_order)
      from public.rbap_offerings o left join public.rbap_subjects b on b.id = o.subject_id
      where o.active and coalesce(b.active, true)), '[]'::jsonb)
    || coalesce((select jsonb_agg(jsonb_build_object(
        'key', 'trip:' || t.id, 'name', t.title, 'detail', t.invoice_wording,
        'price_cents', t.price_cents, 'per', t.price_unit, 'taxable', false) order by t.trip_date, t.sort_order)
      from public.rbap_field_trips t where t.published), '[]'::jsonb);
  if s.picnic_active then
    p := p || jsonb_build_array(
      jsonb_build_object('key','picnic:base','name','Private Picnic on the Farm','detail','Private reservation, up to ' || s.picnic_included_guests || ' guests','price_cents',s.picnic_base_cents,'per','per group','taxable',true),
      jsonb_build_object('key','picnic:guest','name','Private Picnic - Additional Guest','detail','Each guest beyond the ' || s.picnic_included_guests || ' included, up to ' || s.picnic_max_guests || ' guests total','price_cents',s.picnic_extra_guest_cents,'per','per guest','taxable',true));
    if s.pizza_active then
      p := p || jsonb_build_array(
        jsonb_build_object('key','pizza:cheese','name','Homemade Pizza - Cheese','detail',null,'price_cents',s.pizza_cheese_cents,'per','each','taxable',true),
        jsonb_build_object('key','pizza:pepperoni','name','Homemade Pizza - Pepperoni','detail',null,'price_cents',s.pizza_pepperoni_cents,'per','each','taxable',true));
    end if;
  end if;
  if s.addon_active then
    p := p || jsonb_build_array(jsonb_build_object('key','picnic:addon','name','Picnic Add-On After Class','detail','Private Picnic on the Farm after a morning class','price_cents',s.addon_price_cents,'per','per group','taxable',true));
  end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.category, i.name) from rrm_operations.billing_items i), '[]'::jsonb),
    'programs', p);
end $$;

update rrm_operations.billing_items
   set detail = 'Expert Gardener Potting Mix for Indoor & Outdoor Container Plants, 2 cu. ft.', updated_at = now()
 where name = 'Potting Mix for Potted Plants_2CF' and detail like '%8 Quarts';
