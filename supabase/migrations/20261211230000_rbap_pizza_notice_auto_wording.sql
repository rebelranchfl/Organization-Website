-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
-- Owner decision 2026-12-11: the pizza wording follows the notice setting automatically.
-- {notice} is filled from "pizza notice (days)" in Picnic & Groups; {max} from the pizza limit.
-- Only replaces the original default wording, so any owner edit is kept.
update public.rbap_copy set value = 'Made fresh for your picnic. Order at least {notice} ahead, up to {max} pizzas.'
  where key = 'pizza_text' and value = 'Made fresh for your picnic. Order at least 1 day ahead, up to 2 pizzas.';
update public.rbap_copy set value = 'Pizza must be ordered at least {notice} ahead. Pick a later date to add pizza.'
  where key = 'pizza_notice_note' and value = 'Pizza needs at least 1 day’s notice. Pick a later date to add pizza.';
update public.rbap_copy set label = 'Picnic window: pizza sentence ({notice} and {max} fill in from your Picnic & Groups settings)' where key = 'pizza_text';
update public.rbap_copy set label = 'Picnic window: shown when the date is too soon for pizza ({notice} fills in from your settings)' where key = 'pizza_notice_note';
