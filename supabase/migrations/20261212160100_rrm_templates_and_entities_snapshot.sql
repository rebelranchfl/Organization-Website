-- Snapshot of rrm_operations templates and entity corrections that were made in production
-- with ad hoc SQL on 12 Dec 2026 (verifier defect 9). Idempotent: on an existing database this
-- changes nothing; on a fresh rebuild it restores the 16 production templates and the
-- owner-corrected entity names. Values copied from production on 12 Dec 2026.
-- AI-Agent: Claude (claude-opus-5-5) · Session: RRM Back Office — Build back office Kanban and confirmations (2026-12-12)
insert into rrm_operations.templates
  (id, entity_code, title, category, primary_person, backup_person, standard_minutes, weekdays, active, recurrence,
   min_days, max_days, last_reported_rotation, next_planned_date, temporary, parent_template_id, review_on, expires_on, end_reason)
overriding system value values
  (1,  null, 'Morning feeding and watering', 'animal care', null, null, 120, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, false, null, null, null, null),
  (2,  null, 'Evening feeding and watering', 'animal care', null, null, 120, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, false, null, null, null, null),
  (3,  null, 'Animal condition monitoring', 'animal care', null, null, null, '{0,1,2,3,4,5,6}', true, 'subtask', null, null, null, null, false, 1, null, null, null),
  (4,  null, 'Enclosure inspection', 'maintenance', null, null, null, '{0,1,2,3,4,5,6}', true, 'subtask', null, null, null, null, false, 1, null, null, null),
  (6,  null, 'Rabbit maintenance', 'animal care', null, null, 60, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, false, null, null, null, null),
  (7,  null, 'Agricultural production', 'agriculture', null, null, null, '{0,1,2,3,4,5,6}', true, 'as_needed', null, null, null, null, false, null, null, null, null),
  (8,  null, 'Black male pig rotation and shelter relocation', 'rotation', null, null, null, '{0,1,2,3,4,5,6}', true, 'window', 3, 7, null, '2026-12-14', false, null, null, null, null),
  (9,  null, 'Hydroponic and aquaponic operations', 'agriculture', null, null, null, '{0,1,2,3,4,5,6}', true, 'as_needed', null, null, null, null, false, null, null, null, null),
  (10, null, 'Female pig group rotation and shelter relocation', 'rotation', null, null, null, '{0,1,2,3,4,5,6}', true, 'window', 3, 7, null, '2026-12-13', false, null, null, null, null),
  (11, null, 'Female pig group socialization', 'temperament', null, null, 60, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, false, null, null, null, null),
  (12, null, 'White male pig socialization', 'temperament', null, null, 60, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, false, null, null, null, null),
  (13, null, 'Bertha additional prenatal socialization', 'temperament', null, null, 60, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, true, null, '2026-12-19', null, null),
  (14, null, 'Black male pig socialization', 'temperament', null, null, 60, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, false, null, null, null, null),
  (15, null, 'Duck rotation', 'rotation', null, null, null, '{0,1,2,3,4,5,6}', true, 'window', 7, 7, null, '2026-12-12', false, null, null, null, null),
  (16, null, 'White male pig rotation and shelter relocation', 'rotation', null, null, null, '{0,1,2,3,4,5,6}', true, 'window', 3, 7, '2026-12-11', null, false, null, null, null, null),
  (17, null, 'Female chicken rotation', 'rotation', null, null, null, '{0,1,2,3,4,5,6}', true, 'daily', null, null, null, null, false, null, null, null, null)
on conflict (id) do nothing;
select setval(pg_get_serial_sequence('rrm_operations.templates', 'id'), greatest((select max(id) from rrm_operations.templates), 17));

update rrm_operations.entities set name = 'Faith Family Nature Church Inc.',
  notes = 'Owner corrected legal name 2026-12-12; prior Bay Family Nature name erroneous. Rebel Ranch Ministries is a program umbrella, not a separate entity.'
  where code = 'FFN' and name is distinct from 'Faith Family Nature Church Inc.';
update rrm_operations.entities set name = 'RRM Resources Inc',
  notes = 'Florida nonprofit corporation Sunbiz N26000013845 active; owner reports no Form 1023 filed or IRS determination received; plans Form 1023-EZ subject to eligibility.'
  where code = 'RRM' and name is distinct from 'RRM Resources Inc';
