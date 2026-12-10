-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
-- Owner-approved 2026-12-10:
--   * "Show instructor bios" on/off switch (starts OFF).
--   * Instructor photo per course (uploaded in the back office).
--   * Every Page Wording line can be hidden from the page, and the remaining fixed page text
--     (menu, links, labels, closing links, proof strip) becomes editable.

alter table public.rbap_settings add column show_bios boolean not null default false;
alter table public.rbap_subjects add column instructor_photo_url text
  check (instructor_photo_url is null or instructor_photo_url ~ '^https://');
alter table public.rbap_copy add column hidden boolean not null default false;

-- Public instructor photos. Anyone can view; only admins upload, replace or delete.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rbap-instructor-photos', 'rbap-instructor-photos', true, 5242880,
        array['image/png', 'image/jpeg', 'image/webp'])  -- no SVG: SVG files can carry scripts
on conflict (id) do nothing;

create policy rbap_instructor_photos_admin_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'rbap-instructor-photos' and (select private.is_admin()));
create policy rbap_instructor_photos_admin_update on storage.objects
  for update to authenticated
  using (bucket_id = 'rbap-instructor-photos' and (select private.is_admin()))
  with check (bucket_id = 'rbap-instructor-photos' and (select private.is_admin()));
create policy rbap_instructor_photos_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'rbap-instructor-photos' and (select private.is_admin()));

insert into public.rbap_copy (key, label, value, sort_order) values
  ('nav_classes', 'Menu: classes link', 'Classes', -9),
  ('nav_picnic', 'Menu: picnic link', 'Private Picnic', -8),
  ('nav_why', 'Menu: why us link', 'Why Us', -7),
  ('nav_grow', 'Menu: grow your own link', 'Grow Your Own', -6),
  ('header_cta', 'Menu: orange button (opens the picnic window)', 'Visit Our Animals', -5),
  ('from_prefix', 'Classes section: words before the lowest price', 'Workshops from', 10),
  ('from_suffix', 'Classes section: words after the lowest price', 'per student', 10),
  ('link_course_details', 'Classes section: course details link', 'Course details', 12),
  ('link_tuition', 'Classes section: tuition link', 'Tuition & fees', 12),
  ('link_bios', 'Classes section: instructor bios link (shown only when bios are switched on)', 'Instructor bios', 12),
  ('card_details', 'Course cards: details link', 'Details', 13),
  ('card_button', 'Course cards: button', 'Choose Dates', 13),
  ('see_more', 'Why us section: "See more" link on phones', 'See more', 16),
  ('proof_heading', 'Grow your own section: proof strip heading', 'We practice what we preach.', 21),
  ('proof_text', 'Grow your own section: proof strip sentence', 'Rebel Ranch Ministries grows food, raises animals, builds systems, tests ideas, and shares what actually works. We live this every day.', 21),
  ('closer_follow_title', 'Bottom links: Follow title', 'Follow the Journey', 27),
  ('closer_follow_text', 'Bottom links: Follow sentence', 'Stories, updates, and what’s growing at Rebel Ranch Ministries.', 27),
  ('closer_animal_title', 'Bottom links: Sponsor an Animal title', 'Sponsor an Animal', 28),
  ('closer_animal_text', 'Bottom links: Sponsor an Animal sentence', 'Help care for an animal and support the mission of Rebel Ranch Ministries.', 28),
  ('closer_child_title', 'Bottom links: Sponsor a Child’s Workshop title', 'Sponsor a Child’s Workshop', 29),
  ('closer_child_text', 'Bottom links: Sponsor a Child’s Workshop sentence', 'Help cover a child’s workshop tuition.', 29),
  ('closer_merch_title', 'Bottom links: Merch title', 'Rep the Movement', 30),
  ('closer_merch_text', 'Bottom links: Merch sentence', 'Show your support and help spread the mission.', 30),
  ('step_subject', 'Enrollment: "choose a subject" step heading', 'Choose a subject', 41),
  ('step_format', 'Enrollment: "choose a format" step heading', 'Choose a format', 42),
  ('savings_note', 'Enrollment: four-session savings line ({amount} is filled in automatically)', '{amount} less per student than four individual workshops', 43),
  ('compare_note', 'Enrollment: note under Hydroponics/Aquaponics formats', 'This compares tuition totals. The four-session course includes one take-home system per student.', 44)
on conflict (key) do nothing;
