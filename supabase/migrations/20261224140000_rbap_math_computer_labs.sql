-- Record of migration rbap_math_computer_labs, applied live 2026-12-24 (owner decision DEC-035).
-- All labs $200/month, same terms; students use the ranch's equipment; lab descriptions say nothing about materials.
-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
update public.rbap_offerings
   set description = 'Hands-on time in our hydroponics and aquaponics labs, every week. Students do the real work of running living systems on the days that matter: changing water, balancing pH, checking growth. Private or small group (4 at most). The Hydroponics or Aquaponics introductory workshop comes first. Month to month; cancel anytime before the next month starts. Billed on the 1st (first month prorated to the visits left). Missed visits don''t roll over; one make-up visit a month in an open spot.'
 where kind = 'lab' and title = 'Science Lab';
insert into public.rbap_offerings (subject_id, title, format, short_label, price_cents, price_unit, sessions, sort_order, active, kind, level, pep_tag, audience, max_people, description, invoice_wording)
values
 (null, 'Math Lab', 'Weekly lab visit, billed monthly', 'Math Lab, monthly', 20000, 'per month', 4, 210, true, 'lab', 'lab', 'lab_fee', 'homeschool', 4,
  'Hands-on math through building, every week. Students measure, calculate and build real projects: simple construction and woodworking, repair, and electronics such as circuits, wiring and small powered builds. Every project puts the math to work: measurement, fractions, geometry, angles, ratios, budgets and electrical calculations. Private or small group (4 at most). Month to month; cancel anytime before the next month starts. Billed on the 1st (first month prorated to the visits left). Missed visits don''t roll over; one make-up visit a month in an open spot.',
  'Math lab fee — monthly lab membership'),
 (null, 'Computer Lab', 'Weekly lab visit, billed monthly', 'Computer Lab, monthly', 20000, 'per month', 4, 220, true, 'lab', 'lab', 'lab_fee', 'homeschool', 4,
  'Hands-on time on our lab workstations, every week. Students learn about coding, AI, blockchain, automation and systems engineering. Private or small group (4 at most). Month to month; cancel anytime before the next month starts. Billed on the 1st (first month prorated to the visits left). Missed visits don''t roll over; one make-up visit a month in an open spot.',
  'Computer lab fee — monthly lab membership');
-- Decision record DEC-035 was inserted into rrm_operations.compliance_decisions in the same migration.
