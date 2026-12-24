-- Owner decisions 2026-12-23: intro workshops 1 hour, course sessions 1.5 hours; Couples Day has
-- no "golden hour"; "Unplug" and "Family Time" (not "Day"), 1.5 hours each; Family Time stays at 4,
-- more people by advance request; booking limit = one group per time slot (3 slots a day).
update public.rbap_offerings set format = 'Visit for two',
  description = 'Reconnect with the one that matters most. Just the two of you. No phones, no noise, no one needing you. Monthly dates and holidays, limited spots; pairs with the Private Picnic.',
  invoice_wording = 'Couples Day — visit for two'
where title = 'Couples Day';
update public.rbap_offerings set title = 'Unplug', format = 'Private visit for up to 4 friends (1.5 hrs)',
  invoice_wording = 'Unplug — private 1.5-hour visit'
where title = 'Unplug Day';
update public.rbap_offerings set title = 'Family Time', format = 'Private family visit (1.5 hrs)', max_people = 4,
  description = 'Remember the good ol'' days? Explore something new, nowhere to be, everybody laughing. Bring them back. More than 4 people? Request it in advance; extra guests need notice.',
  invoice_wording = 'Family Time — private 1.5-hour visit'
where title = 'Family Day';
update public.booking_event_types set duration_minutes = 60 where slug like 'rbap-%-intro';
update public.rbap_copy set value = E'4 students max per class\nIntroductory workshops: about 1 hour\nFour-session courses: about 1.5 hours per session\nWeekdays, on scheduled dates' where key = 'classes_facts';
update public.rbap_copy set value = 'Introductory workshops are about 1 hour. Each session of a four-session course is about 1.5 hours.' where key = 'session_length';
update public.rbap_settings set max_groups_weekday = 3, max_groups_weekend = 3, max_groups_per_day = 3 where id;
-- Follow-up (applied live as rbap_couples_time_unplug_wording): Couples Day -> Couples Time, 1.5 hours;
-- Unplug no longer says "an afternoon".
update public.rbap_offerings set title = 'Couples Time', format = 'Visit for two (1.5 hrs)', invoice_wording = 'Couples Time — 1.5-hour visit for two' where title = 'Couples Day';
update public.rbap_offerings set description = replace(description, 'an afternoon that actually recharges you', 'time that actually recharges you') where title = 'Unplug';
