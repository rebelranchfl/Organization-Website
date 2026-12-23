-- RRM back office: saved items for invoices and receipts, loaded from FFN's Zoho Books item list.
-- AI-Agent: Claude (claude-opus-5-6) · Session: Zoho receipts and back office invoices (2026-12-23)
-- Owner direction 2026-12-23: move the Zoho items into the back office, pick them from a list on each
-- line, and let the owner add new ones (programs, merch, supplies, anything).
--  * Owner-managed items live in rrm_operations.billing_items (private, owner functions only, audited).
--  * Courses and workshops are NOT copied: they are read live from the website catalog (public.rbap_offerings),
--    so there is one price list. Zoho's Hydroponics/Aquaponics prices and take-home wording predate DEC-028.
--  * Purchase costs and Zoho usage units were not carried over.

create table if not exists rrm_operations.billing_items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  detail text check (length(detail) <= 1000),
  category text not null check (length(btrim(category)) between 1 and 80),
  price_cents bigint not null check (price_cents between 0 and 100000000),
  active boolean not null default true,
  source text not null default 'owner' check (source in ('owner','zoho')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists billing_items_name_key on rrm_operations.billing_items (lower(btrim(name)));
alter table rrm_operations.billing_items enable row level security;
revoke all on rrm_operations.billing_items from public, anon, authenticated;
drop trigger if exists audit_change on rrm_operations.billing_items;
create trigger audit_change after insert or update or delete on rrm_operations.billing_items
  for each row execute function rrm_operations.audit_change();

create or replace function public.rrm_bo_billing_items()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform rrm_operations.billing_require_admin();
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.category, i.name) from rrm_operations.billing_items i), '[]'::jsonb),
    'programs', coalesce((select jsonb_agg(jsonb_build_object(
        'name', coalesce(o.title, s.name || ' - ' || o.format), 'detail', o.invoice_wording,
        'price_cents', o.price_cents, 'per', o.price_unit) order by s.sort_order nulls last, o.sort_order)
      from public.rbap_offerings o left join public.rbap_subjects s on s.id = o.subject_id
      where o.active and coalesce(s.active, true)), '[]'::jsonb));
end $$;

create or replace function public.rrm_bo_billing_item_save(
  p_id uuid, p_name text, p_detail text, p_category text, p_price_cents bigint, p_active boolean default true)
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
    insert into rrm_operations.billing_items (name, detail, category, price_cents, active)
    values (btrim(p_name), nullif(btrim(p_detail), ''), btrim(p_category), p_price_cents, coalesce(p_active, true))
    returning * into i;
  else
    update rrm_operations.billing_items set name = btrim(p_name), detail = nullif(btrim(p_detail), ''),
      category = btrim(p_category), price_cents = p_price_cents, active = coalesce(p_active, true), updated_at = now()
    where id = p_id returning * into i;
    if not found then raise exception 'That item no longer exists'; end if;
  end if;
  return to_jsonb(i);
end $$;

revoke all on function public.rrm_bo_billing_items() from public, anon, authenticated;
revoke all on function public.rrm_bo_billing_item_save(uuid,text,text,text,bigint,boolean) from public, anon, authenticated;
grant execute on function public.rrm_bo_billing_items() to authenticated;
grant execute on function public.rrm_bo_billing_item_save(uuid,text,text,text,bigint,boolean) to authenticated;

insert into rrm_operations.billing_items (source, category, name, detail, price_cents) values
('zoho','Picnics','Private Picnic on the Farm','Private reservation for one family or group, up to 4 guests, 90 minutes. Bring your own picnic; animal feed and snacks available for purchase. Not Home Education Instructional Program tuition.',7000),
('zoho','Picnics','Private Picnic - Additional Guest','Each guest beyond the 4 included with a Private Picnic on the Farm, up to 6 guests total.',1000),
('zoho','Picnics','Picnic Add-On After Class','Private Picnic on the Farm after a morning class, per group (12:00-1:30). Not Home Education Instructional Program tuition; invoice separately from course tuition.',1000),
('zoho','Other programs','Agriculture Programs','Animal Care & Farm Systems',25000),
('zoho','Other programs','Creation Station','Art Lessons',15000),
('zoho','Other programs','Horticultural','Gardening & Cultivation',15000),
('zoho','Other programs','Rebel Ranch','Baking/Cooking',17500),
('zoho','Water gear','Kayak - Watersports','Kayak - Pelican',92700),
('zoho','Water gear','Paddles (Set)','Paddles (Set)',4999),
('zoho','Water gear','Life Jacket -Youth','Youth Life Jacket',8900),
('zoho','Animal supplies','Duck/Flock Dabbler Station (waterer)','Watering station for Waterfowl Large (Flock size)',9999),
('zoho','Animal supplies','Animal Husbandry Cleaning Supply Starter Kit','Cleaning Brush, Cleaning Head, Cleaning Bucket, Spray Bottle, Broom & Dustpan Combo',8999),
('zoho','Animal supplies','Rabbit Grooming Kit','Coat deodorizer, brush, nails, flea comb, ear cleaner and deodorizer',6999),
('zoho','Animal supplies','Cleaning Detergent','Cleaning Detergent for Animal Waste',1999),
('zoho','Animal supplies','Automatic Rabbit Water','Rabbit waterer Gravity Fed',2999),
('zoho','Animal supplies','Rabbit Feeder','lg feeder',1999),
('zoho','Animal supplies','Pig Feeder','Pig Feeder Metal',9999),
('zoho','Animal supplies','Cleaning Vinegar','Cleaning Vinegar Gal',2999),
('zoho','Animal supplies','Hay Bedding','50lb Bedding Material',7999),
('zoho','Fencing','Isolators - Wood - Screw In','Screw in isolators for wood',6500),
('zoho','Fencing','Isolators - Metal - 25pk','25pk t-post isolators',899),
('zoho','Fencing','6ft T-Post - Temporary- Fencing','Temporary Fence Post 6ft',899),
('zoho','Fencing','Poly wire -Temporary Fencing','6-strand roll',6999),
('zoho','Fencing','Step in Posts','50" Temporary Step in Post 50 pack',14999),
('zoho','Garden and greenhouse','40 Cell Seed Starter with humidity dome','5 Pack Seed Starter Tray, Mini Propagator Greenhouse Grow Kit',2999),
('zoho','Garden and greenhouse','Greenhouse/Garden/Plant Misting Kit','1/8 Inch misting kit with brass nozzle',6999),
('zoho','Garden and greenhouse','Irrigation Tubing Accessories_1/2in','4 corners, 4 3-way splitters, 4 on/off, 4 splice, 4 GHT, for 1/2 irrigation tubing',4999),
('zoho','Garden and greenhouse','Greenhouse Heater','Heater for Greenhouse',8999),
('zoho','Garden and greenhouse','Garden Irrigation tubing','Irrigation Tubing 1/2 Inch Black',7499),
('zoho','Garden and greenhouse','Galvanized Metal Raised Garden Bed_3BLK','Galvanized Raised Garden Bed in Black',12000),
('zoho','Garden and greenhouse','Garden Soil_2CF','Expert Gardener Garden Soil for In-Ground Plants, 2 cu. ft.',1499),
('zoho','Garden and greenhouse','Potting Mix for Potted Plants_2CF','Expert Gardener Potting Mix for Indoor & Outdoor Container Plants, 8 Quarts',1999),
('zoho','Garden and greenhouse','Organic Raised Bed Soil_1.5 cuft','Expert Gardener Organic Raised Bed Soil, Peat-Free, Worm Castings & Mycorrhiza, Feeds up to 3 Months, 1.5 cu ft',999),
('zoho','Garden and greenhouse','Coco Coir Bricks (Organic)-10pk','Coco Coir Brick expands to 80 qts',4999),
('zoho','Garden and greenhouse','Plant Trays_10 (1020)','Plant Propagation Trays - No Drainage',5599),
('zoho','Garden and greenhouse','Plant Trays with drainage_10 (1020)','Mesh Bottom 1020 Propagation Tray',4999),
('zoho','Garden and greenhouse','Greenhouse','Outdoor Greenhouse',24999),
('zoho','Buckets and kits','5 Gal Buckets_FG_5pk','5gal buckets with lid_FG',4999),
('zoho','Buckets and kits','DIY Mechanical Assembly Kit - Outdoor Storage Build','DIY kit to build your own outdoor storage container. Assembly Instructions Included.',24900)
on conflict do nothing;
