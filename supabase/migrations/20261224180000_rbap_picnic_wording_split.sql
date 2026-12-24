-- Owner rule 2026-12-24: anything switched off in the back office does not show on the website.
-- The picnic was written into two class sentences; it now has its own line that follows the picnic switch.
-- Only the original wording is replaced, so an owner edit is never overwritten.
begin;
update public.rbap_copy set value = 'Small-group homeschool classes on weekdays, on the farm at Rebel Ranch in Trenton, Florida.'
 where key = 'hero_text' and value = 'Small-group homeschool classes on weekdays and private family picnics on the farm, at Rebel Ranch in Trenton, Florida.';
update public.rbap_copy set value = 'Small groups for undivided attention, real education, and hands-on learning.'
 where key = 'enroll_small_groups' and value = 'Small groups for undivided attention, real education, and hands-on learning. Weekends are reserved for Private Picnic on the Farm.';
insert into public.rbap_copy (key, label, value, sort_order)
values ('enroll_weekend_note', 'Enrollment: weekend line (shows only while Private Picnic is on)', 'Weekends are reserved for Private Picnic on the Farm.', 21)
on conflict (key) do nothing;
commit;
