-- Lab Membership and workshop price alignment (owner decisions 2026-12-20, recorded as DEC-028).
-- AI-Agent: Claude (claude-opus-5-5) · Session: PEP/HEIP structure for RBAP & RRA offerings (2026-12-20)
--
--  * Hydroponics and Aquaponics introductory workshops: $75, the same as every other workshop
--    (no take-home materials any more; everything stays on the ranch). LIVE price change, owner-approved.
--  * Hydroponics and Aquaponics four-session courses retired (switched off, kept for history).
--  * One Lab Membership for all labs: $200 a month, one visit a week, private or small group (4 max).
--    Added hidden until the website update. Replaces the unpriced Solar Lab placeholder (solar joins the
--    membership when ready).
--  * Booking type "Lab Membership — Weekly Lab Block" added switched off, with no days set, so the owner sets
--    the lab blocks (her maintenance days) on the existing Booking Types screen.

update public.rbap_offerings o set price_cents = 7500
  from public.rbap_subjects s
 where s.id = o.subject_id and s.name in ('Hydroponics','Aquaponics') and o.sessions = 1;

update public.rbap_offerings o set active = false
  from public.rbap_subjects s
 where s.id = o.subject_id and s.name in ('Hydroponics','Aquaponics') and o.sessions = 4;

delete from public.rbap_offerings o
 where o.subject_id is null and o.title = 'Solar Lab'
   and not exists (select 1 from public.rbap_requests r where r.offering_id = o.id);

insert into public.rbap_offerings (subject_id, title, description, format, short_label, price_cents, price_unit, sessions,
  sort_order, active, kind, level, pep_tag, invoice_wording, audience, included_people, extra_person_cents, max_people)
select null, 'Lab Membership',
  'Hands-on time in our hydroponics and aquaponics labs, every week. We keep the systems running; you come on the days that matter: changing water, balancing pH, checking growth. Private or small group (4 at most), so everyone gets hands on everything. Nothing to buy: no tank, no fish, no equipment. All equipment stays at the lab. The introductory workshop comes first. Month to month; cancel anytime before the next month starts. Billed on the 1st (first month prorated to the visits left). Missed visits don''t roll over; one make-up visit a month in an open spot.',
  'Weekly lab visit, billed monthly', 'Lab Membership', 20000, 'per month', 4, 200, false,
  'lab', 'lab', 'lab_fee', 'Science & Math Lab Fee — monthly lab membership (hydroponics and aquaponics)',
  'homeschool', 1, null, 4
where not exists (select 1 from public.rbap_offerings where subject_id is null and title = 'Lab Membership');

insert into public.booking_event_types (name, slug, description, duration_minutes, max_party_size, capacity_per_slot,
  min_notice_hours, max_days_ahead, active, sort_order, payment_required)
select 'Lab Membership — Weekly Lab Block', 'rbap-lab-membership-block',
  'Weekly lab block for Lab Members (hydroponics and aquaponics). Set these on maintenance days: water changes, pH balancing, growth checks. 4 students at most per block.',
  60, 4, 4, 24, 60, false, 200, false
where not exists (select 1 from public.booking_event_types where slug = 'rbap-lab-membership-block');
