-- RBAP catalog categories (OPEN-011) and Field Trips (OPEN-010).
-- AI-Agent: Claude (claude-opus-5-5) · Session: PEP/HEIP structure for RBAP & RRA offerings (2026-12-19)
-- Owner go-ahead 2026-12-19 ("Do 1 through 3"). Decisions applied: DEC-001, DEC-006, DEC-007, DEC-012, DEC-014, DEC-018
-- (rrm_operations.compliance_decisions).
--
-- What changes:
--  * rbap_offerings gains: kind (activity|course|lab|kit), level (explore|learn|hands_on|lab|kit), pep_tag (internal),
--    invoice_wording, and title/description for offerings that are not tied to a course subject (Explore, labs).
--    price_cents may be empty; an offering cannot be shown until it has a price.
--  * Existing 12 offerings are tagged: 1-session = Learn / HEIP activity; 4-session = Hands-On / HEIP course.
--  * New unpriced, hidden offerings: Explore, Hydroponics Lab, Aquaponics Lab, Solar Lab (no subject, so the current
--    public page — which lists only offerings under a course subject — does not show them).
--  * "Animal Care & Husbandry" renamed "Animal Husbandry" (DEC-012).
--  * New table rbap_field_trips + public photo bucket. A trip can be published only with a date, a lesson objective
--    and a price. Public visitors can read published trips only; admins manage everything.
--  * The public website does not yet list field trips or the new offerings — that is the website update (OPEN-013).

-- 1. Catalog categories --------------------------------------------------------------
alter table public.rbap_offerings alter column subject_id drop not null;
alter table public.rbap_offerings alter column price_cents drop not null;
alter table public.rbap_offerings
  add column if not exists title text check (title is null or length(btrim(title)) between 1 and 120),
  add column if not exists description text,
  add column if not exists kind text not null default 'course' check (kind in ('activity','course','lab','kit')),
  add column if not exists level text check (level is null or level in ('explore','learn','hands_on','lab','kit')),
  add column if not exists pep_tag text not null default 'none' check (pep_tag in
    ('heip_activity','heip_course','lab_fee','field_trip_fee','elective_equipment','subscription_kit','none')),
  add column if not exists invoice_wording text check (invoice_wording is null or length(invoice_wording) <= 200);

alter table public.rbap_offerings drop constraint if exists rbap_offerings_named;
alter table public.rbap_offerings add constraint rbap_offerings_named check (subject_id is not null or title is not null);
alter table public.rbap_offerings drop constraint if exists rbap_offerings_priced_when_shown;
alter table public.rbap_offerings add constraint rbap_offerings_priced_when_shown check (not active or price_cents is not null);

comment on column public.rbap_offerings.pep_tag is
  'Internal only (DEC-001): how a PEP family may pay. Never shown on the website except as the small "PEP families welcome" note.';
comment on column public.rbap_offerings.invoice_wording is
  'Exact invoice line text. HEIP items use "Home Education Instructional Program tuition" (DEC-018).';

update public.rbap_subjects set name = 'Animal Husbandry' where name = 'Animal Care & Husbandry';

update public.rbap_offerings o
   set kind = case when o.sessions = 1 then 'activity' else 'course' end,
       level = case when o.sessions = 1 then 'learn' else 'hands_on' end,
       pep_tag = case when o.sessions = 1 then 'heip_activity' else 'heip_course' end,
       invoice_wording = coalesce(o.invoice_wording,
         'Home Education Instructional Program tuition — ' || s.name || ', ' || lower(o.format))
  from public.rbap_subjects s
 where s.id = o.subject_id and o.level is null;

insert into public.rbap_offerings (subject_id, title, description, format, short_label, price_cents, price_unit, sessions,
  sort_order, active, kind, level, pep_tag, invoice_wording)
select null, v.title, v.description, v.format, v.short_label, null, 'per student', 1, v.sort_order, false,
       v.kind, v.level, v.pep_tag, v.invoice_wording
from (values
  ('Explore', 'About 1.5 hours on the ranch: nature, the animals, and a short lesson. No chores.', 'Explore visit', 'Explore',
   5, 'activity', 'explore', 'heip_activity', 'Home Education Instructional Program tuition — Explore visit'),
  ('Hydroponics Lab', 'Science and math lab. All necessary materials and equipment provided.', 'Lab session', 'Lab',
   500, 'lab', 'lab', 'lab_fee', 'Science & Math Lab Fee — Hydroponics'),
  ('Aquaponics Lab', 'Science and math lab. All necessary materials and equipment provided.', 'Lab session', 'Lab',
   510, 'lab', 'lab', 'lab_fee', 'Science & Math Lab Fee — Aquaponics'),
  ('Solar Lab', 'Science and math lab. All necessary materials and equipment provided.', 'Lab session', 'Lab',
   520, 'lab', 'lab', 'lab_fee', 'Science & Math Lab Fee — Solar')
) as v(title, description, format, short_label, sort_order, kind, level, pep_tag, invoice_wording)
where not exists (select 1 from public.rbap_offerings o where o.subject_id is null and o.title = v.title);

-- 2. Field trips ---------------------------------------------------------------------
create table if not exists public.rbap_field_trips (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 120),
  destination text not null check (length(btrim(destination)) between 1 and 160),
  destination_address text check (destination_address is null or length(destination_address) <= 300),
  trip_date date,
  start_time time,
  end_time time,
  meet_point text check (meet_point is null or length(meet_point) <= 300),
  lesson_objective text,
  description text,
  included text not null default 'Admission, instruction and transportation',
  price_cents integer check (price_cents is null or price_cents >= 0),
  price_unit text not null default 'per student',
  spots integer check (spots is null or spots between 1 and 200),
  photo_url text check (photo_url is null or photo_url ~ '^https://'),
  invoice_wording text check (invoice_wording is null or length(invoice_wording) <= 200),
  pep_tag text not null default 'field_trip_fee' check (pep_tag in ('field_trip_fee','none')),
  published boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rbap_field_trips_times check (end_time is null or start_time is null or end_time > start_time),
  constraint rbap_field_trips_ready_to_publish check (
    not published or (trip_date is not null and price_cents is not null
                      and lesson_objective is not null and length(btrim(lesson_objective)) > 0))
);
create index if not exists rbap_field_trips_date_idx on public.rbap_field_trips (trip_date);

comment on table public.rbap_field_trips is
  'Owner-managed field trips (DEC-014): one per-student fee covering admission, instruction and transportation. Food and transport are never separate or optional charges on these.';

drop trigger if exists rbap_field_trips_set_updated_at on public.rbap_field_trips;
create trigger rbap_field_trips_set_updated_at before update on public.rbap_field_trips
  for each row execute function private.set_updated_at();

alter table public.rbap_field_trips enable row level security;
revoke all on public.rbap_field_trips from anon, authenticated, public;
grant all on public.rbap_field_trips to service_role;
grant select on public.rbap_field_trips to anon;
grant select, insert, update, delete on public.rbap_field_trips to authenticated;

drop policy if exists rbap_field_trips_public_select on public.rbap_field_trips;
create policy rbap_field_trips_public_select on public.rbap_field_trips for select to anon, authenticated
  using (published or (select private.is_admin()));
drop policy if exists rbap_field_trips_admin_insert on public.rbap_field_trips;
create policy rbap_field_trips_admin_insert on public.rbap_field_trips for insert to authenticated
  with check ((select private.is_admin()));
drop policy if exists rbap_field_trips_admin_update on public.rbap_field_trips;
create policy rbap_field_trips_admin_update on public.rbap_field_trips for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
drop policy if exists rbap_field_trips_admin_delete on public.rbap_field_trips;
create policy rbap_field_trips_admin_delete on public.rbap_field_trips for delete to authenticated
  using ((select private.is_admin()));

-- Public field trip photos. Anyone can view; only admins upload, replace or delete. No SVG (can carry scripts).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rbap-field-trip-photos', 'rbap-field-trip-photos', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists rbap_field_trip_photos_admin_insert on storage.objects;
create policy rbap_field_trip_photos_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'rbap-field-trip-photos' and (select private.is_admin()));
drop policy if exists rbap_field_trip_photos_admin_update on storage.objects;
create policy rbap_field_trip_photos_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'rbap-field-trip-photos' and (select private.is_admin()))
  with check (bucket_id = 'rbap-field-trip-photos' and (select private.is_admin()));
drop policy if exists rbap_field_trip_photos_admin_delete on storage.objects;
create policy rbap_field_trip_photos_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'rbap-field-trip-photos' and (select private.is_admin()));
