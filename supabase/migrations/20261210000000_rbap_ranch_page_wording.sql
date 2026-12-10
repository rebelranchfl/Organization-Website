-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
-- "Come to the ranch" page layout: adds the new page sentences to RBAP Page Wording so the owner
-- can edit them in booking-admin.html. Lists use one line per item.
-- Removes the wording for the two cards this layout replaces (Learn With Us card, picnic card).
-- Only updates the picnic feed/snacks sentence if it is still the original wording.

delete from public.rbap_copy where key in
  ('learn_card_heading', 'learn_card_text', 'learn_card_button',
   'picnic_card_heading', 'picnic_card_text', 'picnic_card_button');

update public.rbap_copy
   set value = 'Add a Rebel Ranch mason jar of animal feed for $5. The jar is yours to keep. Snacks are available too, or bring your own.'
 where key = 'picnic_snacks'
   and value = 'Animal feed and snacks are available for purchase, or bring your own. Your choice.';

-- Owner decision 2026-12-10: trust and confirm; families pay by PayPal or cash on the day.
update public.rbap_copy
   set value = 'Select your preferred dates and times. We’ll review availability and email you the proposed date or, for a four-session course, all four dates. Once you agree to the schedule, we’ll confirm your spot. Pay by PayPal or cash on the day.'
 where key = 'enroll_process'
   and value = 'Select your preferred dates and times. We’ll review availability and email you the proposed date or, for a four-session course, all four dates. Once you agree to the schedule, we’ll send your PayPal link. Your spot is reserved once we receive payment.';

update public.rbap_copy
   set value = 'We’ll confirm your date by email. Pay by PayPal or cash on the day.'
 where key = 'picnic_process'
   and value = 'We’ll confirm your date by email and send your PayPal link. Your reservation is held once we receive payment.';

insert into public.rbap_copy (key, label, value, sort_order) values
  ('hero_heading', 'Top of page: headline', 'Real farm. Real animals. Real learning.', 1),
  ('hero_text', 'Top of page: sentence under the headline', 'Small-group homeschool classes on weekdays and private family picnics on the farm, at Rebel Ranch in Trenton, Florida.', 2),
  ('hero_button', 'Top of page: main button', 'See Classes & Dates', 3),
  ('hero_secondary', 'Top of page: picnic link', 'Planning a family visit? Reserve a private picnic', 4),
  ('classes_kicker', 'Classes section: small label above the heading', 'Homeschool classes', 5),
  ('classes_heading', 'Classes section: heading', 'Small classes. Hands-on learning.', 6),
  ('classes_text', 'Classes section: description', 'Your child learns by doing: feeding animals, building soil, planting, and asking questions with an instructor right beside them.', 7),
  ('classes_facts', 'Classes section: quick facts (one per line)', E'4 students max per class\nAbout 2 hours per session\nWeekdays, 10:00–12:00 or 1:30–3:30\nIntroductory workshops or four-session courses', 8),
  ('pep_heading', 'Classes section: PEP badge heading', 'PEP families welcome', 9),
  ('pep_text', 'Classes section: PEP badge sentence', 'We provide the tuition & fee schedule, course descriptions, and itemized invoices.', 11),
  ('academy_line', 'Classes section: Rebel Ranch Academy line', 'Courses are offered through Rebel Ranch Academy, a program of Rebel Ranch Ministries.', 12),
  ('courses_pick', 'Classes section: heading above the course cards', 'Pick a course to see open dates', 13),
  ('why_kicker', 'Why us section: small label', 'What makes it different', 14),
  ('why_heading', 'Why us section: heading', 'This isn’t a crowded farm day.', 15),
  ('why_list', 'Why us section: list (one per line)', E'Small groups, so every child gets hands-on time and real answers\nPigs that race the ATVs and roll over for belly rubs\nKunekune, Meishan and Blue Butt pigs, plus rabbits, ducks, chickens and a worm farm\nNatural farm snacks right off the land, like grapevines and acorns\nPonds, wooded trails and hammocks to slow down and take it all in\nA working farm in progress: see what’s finished and what we’re building next', 16),
  ('picnic_band_kicker', 'Picnic section: small label', 'Limited reservations', 17),
  ('picnic_band_heading', 'Picnic section: heading', 'Private Picnic on the Farm', 18),
  ('picnic_band_text', 'Picnic section: description', 'The farm is yours. Bring a basket and a blanket. One family or group per reservation, hosted by us, with no crowds and no strangers.', 19),
  ('picnic_band_list', 'Picnic section: list (one per line; the price line is automatic)', E'Perfect for small birthdays, date picnics, family photos, grandparent days, and homeschool friends\nAdd a Rebel Ranch mason jar of animal feed for $5. The jar is yours to keep.\nWeekends are picnic-only, with one private reservation each weekend day', 20),
  ('picnic_band_button', 'Picnic section: button', 'Reserve a Picnic', 21),
  ('grow_kicker', 'Grow your own section: small label', 'Grow your own', 22),
  ('grow_heading', 'Grow your own section: heading', 'Whether you’re on a ranch or a balcony…', 23),
  ('grow_text', 'Grow your own section: sentence', 'Want fresh food, animals, and more abundance at home? Start with the space you have.', 24),
  ('grow_space_button', 'Grow your own section: small-space button', 'Small Space? Start Here', 25),
  ('grow_land_button', 'Grow your own section: land button', 'Got Land? Let’s Talk', 26),
  ('waitlist_summary', 'Booking windows: waitlist link', 'Date you want is booked? Join the waitlist', 310)
on conflict (key) do nothing;
