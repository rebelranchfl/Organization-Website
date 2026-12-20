-- Experience offerings and group pricing (owner decisions DEC-022 to DEC-025, rrm_operations.compliance_decisions).
-- AI-Agent: Claude (claude-opus-5-5) · Session: PEP/HEIP structure for RBAP & RRA offerings (2026-12-20)
-- Owner go-ahead 2026-12-20: "I want you to do number 1, the offerings and the prices in the back office."
--
-- What changes:
--  * rbap_offerings.kind and .level accept 'experience' (Reconnect, Unplug Day, Family Day, Little Ones, ...).
--  * New group-pricing fields: included_people (how many the base price covers), extra_person_cents (each extra
--    person), max_people (the cap), plus audience (the door it belongs to, e.g. 'college', 'families').
--  * New offerings added HIDDEN (active = false), not tied to a course subject, so the live public page does not
--    show them. They appear on the site only with the website update (design handoff
--    website_design_handoff_2026_12_20).
--  * Explore gets its approved price ($55) but stays hidden.
--  * Live class and picnic prices are NOT changed by this migration (owner to confirm timing).

alter table public.rbap_offerings drop constraint if exists rbap_offerings_kind_check;
alter table public.rbap_offerings add constraint rbap_offerings_kind_check
  check (kind in ('activity','course','lab','kit','experience'));
alter table public.rbap_offerings drop constraint if exists rbap_offerings_level_check;
alter table public.rbap_offerings add constraint rbap_offerings_level_check
  check (level is null or level in ('explore','learn','hands_on','lab','kit','experience'));

alter table public.rbap_offerings
  add column if not exists audience text check (audience is null or audience in
    ('homeschool','little_ones','families','college','reconnect','couples','learn_to_farm','gifts','groups')),
  add column if not exists included_people integer check (included_people is null or included_people between 1 and 50),
  add column if not exists extra_person_cents integer check (extra_person_cents is null or extra_person_cents >= 0),
  add column if not exists max_people integer check (max_people is null or max_people between 1 and 50);

alter table public.rbap_offerings drop constraint if exists rbap_offerings_people_order;
alter table public.rbap_offerings add constraint rbap_offerings_people_order
  check (max_people is null or included_people is null or max_people >= included_people);

comment on column public.rbap_offerings.included_people is 'How many people the base price covers (e.g. 4 for "$165 up to 4").';
comment on column public.rbap_offerings.extra_person_cents is 'Price for each person beyond included_people, up to max_people.';
comment on column public.rbap_offerings.audience is 'The website door this offering belongs to (DEC-022). Internal.';

update public.rbap_offerings set price_cents = 5500
 where subject_id is null and title = 'Explore' and price_cents is null;

insert into public.rbap_offerings (subject_id, title, description, format, short_label, price_cents, price_unit, sessions,
  sort_order, active, kind, level, pep_tag, invoice_wording, audience, included_people, extra_person_cents, max_people)
select null, v.title, v.description, v.format, v.short_label, v.price, v.unit, 1, v.sort_order, false,
       v.kind, v.level, 'none', v.invoice, v.audience, v.inc, v.extra, v.maxp
from (values
  ('Reconnect', 'You don''t have to explain why you need it. We already know. 1.5 hours of quiet, fresh air and nothing to fix. For two: Reconnect with the one that matters most.',
   'Reconnect visit (1.5 hrs)', 'Reconnect', 7500, 'for one', 100, 'experience', 'experience',
   'Reconnect — 1.5-hour visit', 'reconnect', 1, 3500, 2),
  ('Reconnect for Two', 'Just the two of you. Golden hour. No phones, no noise, no one needing you. Monthly dates and holidays, limited spots; pairs with the Private Picnic.',
   'Golden-hour date (monthly + holidays)', 'For two', null, 'for two', 110, 'experience', 'experience',
   'Reconnect for Two — golden-hour visit', 'couples', 2, null, 2),
  ('Unplug Day', 'Phones down. Vibes up. Grab your people and trade the tech for an afternoon that actually recharges you. School can wait.',
   'Private visit for up to 4 friends', 'Unplug Day', 16500, 'up to 4 people', 120, 'experience', 'experience',
   'Unplug Day — private visit', 'college', 4, null, 4),
  ('Family Day', 'Remember the good ol'' days? Explore something new, nowhere to be, everybody laughing. Bring them back.',
   'Private family visit', 'Family Day', 16500, 'up to 4 people', 130, 'experience', 'experience',
   'Family Day — private visit', 'families', 4, 2500, 6),
  ('Little Ones', 'Keep them busy. Enjoy these moments together. Get them ready for nap time. Price covers one grown-up and one child; the second parent comes free.',
   'About 1 hour, little ones + their grown-up', 'Little Ones', 6500, 'one adult + one child', 140, 'experience', 'experience',
   'Little Ones — farm morning', 'little_ones', 2, 2000, 6),
  ('Learn to Live It', 'Start building the life you can''t stop dreaming about. Two private hours on what you want to build: animals, soil, gardens, feed systems.',
   'Private 2-hour session', 'Learn to Live It', 15000, 'per person', 150, 'activity', null,
   'Learn to Live It — private 2-hour session', 'learn_to_farm', 1, 5000, 2),
  ('By-request course — private', 'In person, one-on-one, scheduled after a short questionnaire. Academy courses by request.',
   'Private session, per hour', 'Private hour', 9500, 'per hour', 160, 'course', null,
   'Rebel Ranch Academy — private session (per hour)', 'homeschool', 1, null, 1),
  ('By-request course — small group', 'In person, 2 to 4 students, scheduled after a short questionnaire. Academy courses by request.',
   'Small-group session, per child per hour', 'Small group', 6000, 'per child per hour', 170, 'course', null,
   'Rebel Ranch Academy — small-group session (per child, per hour)', 'homeschool', 1, null, 4)
) as v(title, description, format, short_label, price, unit, sort_order, kind, level, invoice, audience, inc, extra, maxp)
where not exists (select 1 from public.rbap_offerings o where o.subject_id is null and o.title = v.title);

update public.rbap_offerings set audience = 'homeschool' where audience is null and (subject_id is not null or title in ('Explore','Hydroponics Lab','Aquaponics Lab','Solar Lab'));
