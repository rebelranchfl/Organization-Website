-- RRM back office: compliance register — rules, owner decisions, open items, agent procedures.
-- AI-Agent: Claude (claude-opus-5-5) · Session: PEP/HEIP structure for RBAP & RRA offerings (2026-12-19)
-- Owner direction 2026-12-19: put the PEP rules and the owner's decisions in Supabase so any agent can take an
-- idea, cross-reference it against the requirements and the boundaries, and bring back something finished to
-- review — instead of asking the owner questions the register already answers.
--
-- Design (same pattern as rrm_operations.org_records):
--  * Tables live in rrm_operations (not exposed to the website API). RLS on, no grants to anon/authenticated.
--  * Agents read and write through their database connection. Every change goes to the audit history.
--  * compliance_rules      – one row per rule, with the exact short quote, source link, section, date checked.
--  * compliance_decisions  – one row per owner decision (what was decided, when, which rules it relies on).
--  * compliance_open_items – what is still undecided or unbuilt, so nothing holds up other work.
--  * agent_procedures      – step-by-step instructions agents must follow (PROC-COMP-01 is the main one).
--  * Owner-facing back-office screen for these tables is an open item (OPEN-019), not part of this release.

-- 1. Tables ------------------------------------------------------------------
create table if not exists rrm_operations.compliance_rules (
  code text primary key check (code ~ '^[A-Z]+-[A-Z0-9]+-[0-9]{2,3}$'),
  program text not null default 'PEP' check (program in ('PEP','IRS','FL','OTHER')),
  topic text not null,
  source_name text not null,
  source_url text not null check (source_url like 'https://%'),
  source_section text,
  source_revision text,
  quote text not null check (length(quote) <= 400),
  meaning text not null,
  effect text not null check (effect in ('allowed','prohibited','condition','documentation','pre_auth','conflict','info')),
  applies_to text[] not null default '{}',
  school_year text not null default '2026-27',
  checked_on date not null,
  checked_by text not null,
  status text not null default 'active' check (status in ('active','superseded','needs_recheck')),
  superseded_by text references rrm_operations.compliance_rules(code),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint compliance_rules_applies_to_valid check (applies_to <@ array[
    'all','activity','course','lab','kit','field_trip','add_on','private_reservation','invoice','website','elective','provider']::text[])
);

create table if not exists rrm_operations.compliance_decisions (
  code text primary key check (code ~ '^DEC-[0-9]{3}$'),
  title text not null,
  decision text not null,
  reason text,
  applies_to text[] not null default '{}',
  rule_codes text[] not null default '{}',
  decided_on date not null,
  decided_by text not null default 'owner',
  status text not null default 'locked' check (status in ('locked','superseded')),
  superseded_by text references rrm_operations.compliance_decisions(code),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint compliance_decisions_applies_to_valid check (applies_to <@ array[
    'all','activity','course','lab','kit','field_trip','add_on','private_reservation','invoice','website','elective','provider']::text[])
);

create table if not exists rrm_operations.compliance_open_items (
  code text primary key check (code ~ '^OPEN-[0-9]{3}$'),
  title text not null,
  detail text,
  kind text not null check (kind in ('owner_choice','build','document','verify','research')),
  waiting_on text not null check (waiting_on in ('owner','agent')),
  priority smallint not null default 3 check (priority between 1 and 5),
  status text not null default 'open' check (status in ('open','in_progress','done','dropped')),
  resolved_by_decision text references rrm_operations.compliance_decisions(code),
  resolution_note text,
  opened_on date not null default current_date,
  closed_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint compliance_open_items_closed check (status not in ('done','dropped') or closed_on is not null)
);

create table if not exists rrm_operations.agent_procedures (
  code text primary key check (code ~ '^PROC-[A-Z]+-[0-9]{2}$'),
  title text not null,
  version integer not null default 1,
  applies_when text not null,
  body text not null,
  status text not null default 'active' check (status in ('active','retired')),
  updated_on date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['compliance_rules','compliance_decisions','compliance_open_items','agent_procedures'] loop
    execute format('alter table rrm_operations.%I enable row level security', t);
    execute format('revoke all on rrm_operations.%I from public, anon, authenticated', t);
    execute format('drop trigger if exists %I on rrm_operations.%I', t || '_touch', t);
    execute format('create trigger %I before update on rrm_operations.%I for each row execute function rrm_operations.org_records_touch()', t || '_touch', t);
    execute format('drop trigger if exists audit_change on rrm_operations.%I', t);
    execute format('create trigger audit_change after insert or update or delete on rrm_operations.%I for each row execute function rrm_operations.audit_change()', t);
  end loop;
end $$;

-- 2. Rules (sources read 2026-12-18/19 unless noted) -------------------------------
insert into rrm_operations.compliance_rules
  (code, topic, source_name, source_url, source_section, source_revision, quote, meaning, effect, applies_to, checked_on, checked_by, notes)
values
('PEP-HEIP-01','HEIP eligibility','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Tuition & Fees For Home Education Instructional Programs','Last Modified 2026-10-28',
 'Be a program selected by the parent or guardian … Provide courses or activities for parent-directed education options … Be a business organization (tuition and fees may not be payable to an individual',
 'An eligible HEIP is parent-selected, offers COURSES OR ACTIVITIES that enhance or enrich learning, and is paid to a business organization (FFN), never an individual. Activities qualify, not only full courses. No lesson length is required.',
 'condition', array['activity','course','provider'], '2026-12-19','claude-opus-5-5', null),

('PEP-HEIP-02','Other live instruction','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Tuition & Fees For Home Education Instructional Programs','Last Modified 2026-10-28',
 'All other live instruction … must meet the part-time tutoring requirements.',
 'Live instruction that is NOT part of an HEIP (e.g., stand-alone Zoom tutoring) falls under part-time tutoring credentials. Keep RRA/RBAP instruction inside the HEIP.',
 'condition', array['activity','course'], '2026-12-19','claude-opus-5-5', null),

('PEP-HEIP-03','Eligibility vs. registration','2026-27 PEP Family Handbook','https://www.stepupforstudents.org/?p=67751',
 'Reimbursements / HEIP','2026-27 web edition',
 'Each class or activity must be paid through the school''s EMA marketplace account or by reimbursement.',
 '"Eligible" means meeting the PEP-HEIP-01 criteria. EMA registration is optional: without it families pay FFN and request reimbursement; with it Step Up pays FFN directly after the service.',
 'info', array['provider','invoice'], '2026-12-19','claude-opus-5-5', null),

('PEP-HEIP-04','Published fees and physical location removed (PEP)','2026-27 Summary of Changes','https://sufs.org/handbook-web/program-handbooks-and-purchasing-guides-summary-of-changes/',
 'Item 10 (PEP and UA)','2026-27',
 'removed the requirements for a published tuition and fee schedule and to be operated in a physical location',
 'The Purchasing Guide no longer requires published fees or a physical location for PEP HEIPs. See PEP-HEIP-05 for the conflicting Provider Handbook text.',
 'info', array['provider','website'], '2026-12-09','claude-opus-5-5','Quote is the status doc''s summary of item 10 (checked 2026-12-09), not verbatim Step Up text — re-check before quoting externally.'),

('PEP-HEIP-05','Provider Handbook HEIP paragraph (conflict)','Step Up Provider Handbook','https://www.stepupforstudents.org/handbook-web/provider-handbook/',
 'Home Education Instructional Program','Last Modified 2026-10-29',
 'The program may not be online … Curriculum must be publicly available for review … The program''s tuition and fee schedule must be published.',
 'Conflicts with PEP-HEIP-04. Satisfy both: deliver in person and publish prices and course descriptions on the website.',
 'conflict', array['provider','website','activity','course'], '2026-12-19','claude-opus-5-5', null),

('PEP-DOC-01','Service catalog documents for EMA','HEIP External Guide (Step Up)','https://go.stepupforstudents.org/hubfs/Providers/External-Guides/Home%20Education%20Program-Home%20Education%20Instructional%20Program.pdf',
 'Required Service Catalog documentation','No revision date shown',
 'Tuition & fee schedule … Completed Home Education Participation Agreement form … Descriptions of courses or activities',
 'Three documents are needed to be listed for direct billing in EMA. Step Up specifies no format, fields or file type.',
 'documentation', array['provider','activity','course','lab','field_trip'], '2026-12-19','claude-opus-5-5', null),

('PEP-DOC-02','HEIP reimbursement request contents','2026-27 PEP Family Handbook','https://www.stepupforstudents.org/?p=67751',
 'Reimbursement documentation — HEIP','2026-27 web edition',
 'Scholarship student''s first and last name … Name of the institution or course provider … Course description … Time period of service rendered … Amount of tuition and fees',
 'Every FFN invoice for PEP-eligible items shows: student name, parent name, provider (Faith, Family & Nature Church, Inc.), course/activity description, dates of service, amount, paid status. "Time period" means dates, not lesson length. Proof of payment on letterhead if applicable.',
 'documentation', array['invoice'], '2026-12-19','claude-opus-5-5','Quote wording from the status doc (checked 2026-12-09); content re-confirmed 2026-12-19.'),

('PEP-DOC-03','First-time (unvetted) provider','2026-27 PEP Family Handbook','https://www.stepupforstudents.org/?p=67751',
 'Reimbursement documentation — HEIP','2026-27 web edition',
 'Tuition and fees schedule … Descriptions of courses or activities',
 'The first time a parent submits for FFN (not yet vetted), the parent also attaches our fee schedule and course/activity descriptions. Keep both current and downloadable.',
 'documentation', array['provider','invoice'], '2026-12-19','claude-opus-5-5', null),

('PEP-DOC-04','Itemized invoices','2026-27 PEP Family Handbook','https://www.stepupforstudents.org/?p=67751',
 'Receipts and invoices','2026-27 web edition',
 'Invoices and receipts must itemize all costs, including base cost, taxes, fees, and total paid.',
 'Itemize what FFN CHARGES the family (each priced offering on its own line), not FFN''s internal costs. Provider name must match what Step Up has on file; invoice must show paid in full (stamp, matching amounts, or zero balance). Handwritten notes are not accepted.',
 'documentation', array['invoice'], '2026-12-19','claude-opus-5-5','Handbook text paraphrased by fetch tool; wording is close to, not guaranteed, verbatim.'),

('PEP-DOC-05','Mixed receipts and prohibited fees','2026-27 PEP Family Handbook','https://www.stepupforstudents.org/?p=67751',
 'Receipts and invoices','2026-27 web edition',
 'buying eligible items in a separate transaction is recommended … Prohibited fees, such as food … are not reimbursable',
 'Anything not PEP-eligible (food, animal treats, picnic, pizza, souvenirs) is sold on a SEPARATE transaction, never on the PEP invoice.',
 'documentation', array['invoice','add_on'], '2026-12-19','claude-opus-5-5','Paraphrased by fetch tool.'),

('PEP-DOC-06','Direct pay timing','Step Up Provider Handbook','https://www.stepupforstudents.org/handbook-web/provider-handbook/',
 'Direct Payment For Services','Last Modified 2026-10-29',
 'Parents and guardians cannot request direct payment to a provider until after the service has been rendered.',
 'With EMA direct pay, FFN is paid after the class or trip happens. Advance ticket purchases for field trips must be fronted by FFN or paid by the parent and reimbursed.',
 'condition', array['invoice','field_trip'], '2026-12-19','claude-opus-5-5', null),

('PEP-LAB-01','Lab fees and materials','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Lab Fees & Materials','Last Modified 2026-10-28',
 'Science, math, and computer lab fees and equipment, including lab safety equipment, are eligible expenses. … Lab equipment should be safe for student use and provide opportunities for instruction.',
 'Lab fees are their own eligible expense — no tuition purchase required. Hydroponics, aquaponics and solar labs qualify as science AND math labs when the session includes real science and math work.',
 'allowed', array['lab'], '2026-12-19','claude-opus-5-5', null),

('PEP-FT-01','Field trip fees paid to an HEIP','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Field Trips & Other Activities Needed To Enhance Curriculum','Last Modified 2026-10-28',
 'School field trip fees paid to an eligible private school or eligible home education instructional program',
 'FFN/RRA, as an eligible HEIP, can organize field trips (to the ranch or elsewhere) and charge ONE per-student field trip fee. Internal costs (van, gas, driver, staff) are overhead built into the fee, not itemized.',
 'allowed', array['field_trip'], '2026-12-19','claude-opus-5-5', null),

('PEP-FT-02','Named field trip destinations','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Field Trips & Other Activities Needed To Enhance Curriculum','Last Modified 2026-10-28',
 'Admission to cultural programming events or facilities … Programs or events at aquariums, zoos, or museums … State and National Park admission',
 'Strong destinations for off-site trips: state parks and springs, museums, zoos, aquariums, cultural facilities.',
 'allowed', array['field_trip'], '2026-12-19','claude-opus-5-5', null),

('PEP-FT-03','Field trip conditions','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Field Trips & Other Activities Needed To Enhance Curriculum','Last Modified 2026-10-28',
 'Tickets or admission must be purchased directly from the vendor or an authorized third-party seller.',
 'Student admission only; family packages prorated; no resale tickets. Out-of-state (U.S.) non-school field trips need pre-authorization; outside the U.S. ineligible. Keep trips in Florida.',
 'condition', array['field_trip'], '2026-12-19','claude-opus-5-5', null),

('PEP-PROH-01','Live animals','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Appendix A — Prohibited Items','Last Modified 2026-10-28',
 'Live animals',
 'Never sell or bill live animals (including fish and worms). Program-owned animals used in instruction stay on site and are never listed on an invoice.',
 'prohibited', array['lab','kit','course','add_on'], '2026-12-19','claude-opus-5-5', null),

('PEP-PROH-02','Housing or food for live animals','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Appendix A — Prohibited Items','Last Modified 2026-10-28',
 'Housing or food for live animals',
 'Animal treats/feed (incl. the $5 mason jar) are separate non-PEP sales. Take-home aquaponics includes only plant-growing components; the family supplies its own tank and fish (DEC-010).',
 'prohibited', array['kit','add_on','lab','course'], '2026-12-19','claude-opus-5-5', null),

('PEP-PROH-03','Food and beverage','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Appendix A — Prohibited Items','Last Modified 2026-10-28',
 'Food and beverage',
 'Picnic, pizza, snacks are never part of a PEP-billed price. If food is provided free to everyone, it carries no charge and no line.',
 'prohibited', array['add_on','field_trip','activity'], '2026-12-19','claude-opus-5-5', null),

('PEP-PROH-04','Transportation','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Appendix A — Prohibited Items','Last Modified 2026-10-28',
 'Costs of transportation(including gas, mileage, or public transportation)',
 'Never sell transport as its own or optional line (e.g., "bus seat $10"). Transport cost is overhead inside the single field trip fee (PEP-FT-01).',
 'prohibited', array['field_trip','add_on'], '2026-12-19','claude-opus-5-5', null),

('PEP-PROH-05','Group admissions or rentals','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Appendix A — Prohibited Items','Last Modified 2026-10-28',
 'Group admissions or rentals',
 'Charge per student. Per-group reservations (Private Picnic) are not PEP.',
 'prohibited', array['field_trip','private_reservation'], '2026-12-19','claude-opus-5-5', null),

('PEP-PROH-06','Souvenirs and extras','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Appendix A — Prohibited Items','Last Modified 2026-10-28',
 'Photographs or souvenirs, premium access, and special event tickets outside of basic admission',
 'Souvenirs, photos and premium extras are separate non-PEP sales.',
 'prohibited', array['add_on','field_trip'], '2026-12-19','claude-opus-5-5', null),

('PEP-PROH-07','Household items and home improvements','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Appendix A — Prohibited Items','Last Modified 2026-10-28',
 'Household items that include home improvements, such as irrigation systems',
 'Take-home equipment that improves the home (e.g., a solar setup powering the house, large irrigation) is not sellable through PEP. Solar lab equipment stays on site.',
 'prohibited', array['kit','lab'], '2026-12-19','claude-opus-5-5', null),

('PEP-PROH-08','Digital devices and peripherals','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Appendix A / School Supplies','Last Modified 2026-10-28',
 '3D printers, printers, computer monitors, keyboards, mice, scanners, speakers, headsets, external drives, desktops, laptops, and VR headsets',
 'Do not bundle these into kits or labs sold to families.',
 'prohibited', array['kit','lab'], '2026-12-19','claude-opus-5-5','Fetch-tool summary of the ineligible list; confirm exact wording before quoting externally.'),

('PEP-ELEC-01','Elective lessons and provider qualifications','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Electives / Identifying an Eligible Provider for Enrichment or Elective Subjects','Last Modified 2026-10-28',
 'Minimum of three years of experience in the relevant subject area as demonstrated by employment records',
 'Elective LESSONS (animal husbandry, gardening, culinary, mechanical, woodworking, etc.) need one listed instructor qualification; examples of proof include a resume, website or LinkedIn profile. Back-up route only (DEC-017).',
 'condition', array['elective','provider'], '2026-12-19','claude-opus-5-5', null),

('PEP-ELEC-02','Elective supplies and equipment','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Electives — Elective Course Supplies / Equipment','Last Modified 2026-10-28',
 'Gardening: raised beds, compost tumblers, hydroponic garden kits … Mechanical: screws, wires, lubricants, solder … Mechanical: power tools, engine models',
 'Kits built from listed elective supplies/equipment are eligible purchases. No rule ties these purchases to an elective course or approved elective provider. Equipment: once per two years. Also listed: woodworking supplies/equipment; animal husbandry supplies (bedding, grooming, cleaning) and equipment (heating lamps, incubators, feeders, grooming). Electrical/electronics/robotics are not listed.',
 'allowed', array['kit'], '2026-12-19','claude-opus-5-5', null),

('PEP-KIT-01','Educational subscription kits','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'Instructional Materials — Educational Subscription Kits','Last Modified 2026-10-28',
 'Educational Subscription Kits curated by a kit company are eligible for reimbursement.',
 'Recurring (subscription) kits curated by a kit company are eligible in any subject; must be age and size appropriate (Appendix A). One-time DIY kits use PEP-ELEC-02 instead.',
 'allowed', array['kit'], '2026-12-19','claude-opus-5-5', null),

('PEP-GEN-01','No payments or rebates to parents','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'General Purchasing Provisions — Monetary Benefit','Last Modified 2026-10-28',
 'Parents and guardians may not receive any payment, refund, or rebate of scholarship funds from a vendor',
 'Free extras must be free for every family, part of the experience, with no cash value back to the parent and not PEP-only (DEC-004).',
 'prohibited', array['all'], '2026-12-19','claude-opus-5-5', null),

('PEP-GEN-02','Cash to private sellers','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'General Purchasing Provisions — Cash Purchases','Last Modified 2026-10-28',
 'Cash payments to private sellers are not eligible for reimbursement.',
 '"Private seller" = an individual. FFN is an organization, so FFN sales (incl. kits) are not blocked; invoices must still show paid in full.',
 'condition', array['kit','invoice'], '2026-12-19','claude-opus-5-5', null),

('PEP-GEN-03','Pre-authorization for unlisted items','2026-27 PEP Purchasing Guide','https://www.stepupforstudents.org/handbook-web/pep-purchasing-guide/',
 'General Purchasing Provisions','Last Modified 2026-10-28',
 'Items or services not listed as eligible in this Purchasing Guide require pre-authorization approval',
 'Unlisted items (e.g., solar panels bought by a family, aquaponics tanks) need family pre-authorization; prohibited items can never be pre-authorized. 2026-27 pre-authorization deadline: May 28, 2027.',
 'pre_auth', array['kit','all'], '2026-12-09','claude-opus-5-5','From the status doc (checked 2026-12-09).'),

('PEP-GEN-04','Misrepresentation','Step Up Provider Handbook','https://www.stepupforstudents.org/handbook-web/provider-handbook/',
 'Compliance','Last Modified 2026-10-29',
 'reserves the right to suspend or revoke a provider''s status … misuse, misrepresentation, or fraudulent activity',
 'Descriptions and invoice lines must match what was delivered. Never label a prohibited cost as an eligible one; never charge PEP families a different price for the same item.',
 'condition', array['all'], '2026-12-19','claude-opus-5-5', null),

('FL-STAT-01','HEIP is an authorized use in statute','Florida Statutes s. 1002.395','https://m.flsenate.gov/Statutes/1002.395',
 's. 1002.395(6)(d)4.d.','2026 Florida Statutes',
 'Tuition and fees associated with full-time or part-time enrollment in a home education instructional program;',
 'Statutory basis for HEIP tuition and fees. No instructor credential language attached (unlike tutoring in 4.g.).',
 'allowed', array['activity','course','provider'], '2026-12-09','claude-opus-5-5','From the status doc (checked 2026-12-09).')
on conflict (code) do nothing;
update rrm_operations.compliance_rules set program = 'FL' where code like 'FL-%';

-- 3. Owner decisions ------------------------------------------------------------
insert into rrm_operations.compliance_decisions (code, title, decision, reason, applies_to, rule_codes, decided_on)
values
('DEC-001','One public catalog; PEP is a payment method',
 'Every offering is for the public. PEP families may use their funds on eligible items. PEP tags are internal (Supabase, documents, invoices); the website shows only a small "PEP families welcome" note on eligible items — never a PEP section or PEP-only offering.',
 'The business cannot depend on PEP families alone; capture all funds.', array['all','website'], array['PEP-HEIP-01'], '2026-12-19'),
('DEC-002','Same published price for every family',
 'One published price per offering for everyone, PEP or not. Prices are published on the website.',
 'Charging the scholarship more than the real price is overbilling; publishing also satisfies PEP-HEIP-05.', array['all','website'], array['PEP-GEN-04','PEP-HEIP-05'], '2026-12-19'),
('DEC-003','Prices include overhead',
 'Prices are built to cover overhead (animal feed, fuel, vehicle, staff/supervision, power, printing). Internal costs are never itemized; invoices itemize only what FFN charges.',
 'Normal business pricing; PEP-DOC-04 itemization applies to charges, not internal costs.', array['all','invoice'], array['PEP-DOC-04'], '2026-12-19'),
('DEC-004','Free means free for everyone',
 'A free extra is free to every family, carries no charge and no line item, has no cash value, and is never PEP-only. If a price was raised to cover an item, the item is "included", not "free".',
 'Avoids rebates/incentives to PEP families and misrepresentation.', array['all','invoice'], array['PEP-GEN-01','PEP-GEN-04'], '2026-12-19'),
('DEC-005','Food and animal treats are separate non-PEP sales',
 'Picnic, pizza, people food, souvenirs and animal treats are always separate transactions, never on a PEP invoice. Foraging for animal treats is free; a reusable $5 mason jar of animal treats (doubles as a take-home souvenir) replaces the treat bag. No people snacks are offered for now (allergy risk).',
 null, array['add_on','activity'], array['PEP-PROH-02','PEP-PROH-03','PEP-PROH-06','PEP-DOC-05'], '2026-12-19'),
('DEC-006','Offering levels',
 'Explore = HEIP activity (about 1.5 hours on the ranch, nature and animals, a short real lesson, no chores). Learn = 2-hour intro, HEIP activity. Hands-On = four-session course, HEIP course. Labs = standalone lab fees. Prefer activities over courses where possible. Every activity has a written lesson objective; no lesson length is required.',
 'Many families want their kids in nature and learning without farm labor; others want in-depth hands-on. Nobody is locked out.', array['activity','course','lab'], array['PEP-HEIP-01'], '2026-12-19'),
('DEC-007','Labs are standalone fees',
 'Hydroponics, Aquaponics and Solar labs are science and math labs sold as their own fee. A family can buy a lab alone; buying a lab and an activity/course gives two invoice lines. No price splitting. Lab wording stays simple: lab access with all necessary materials and equipment provided. Lab equipment and lab animals are program-owned and stay at the ranch (not stated on the website).',
 null, array['lab','invoice','website'], array['PEP-LAB-01','PEP-PROH-01','PEP-PROH-07'], '2026-12-19'),
('DEC-008','Learn prices',
 'Learn (2-hour intro) stays: $75 standard subjects; Hydroponics $175 (price includes hydroponic materials); Aquaponics $225. Four-session prices unchanged: $250 standard, Hydroponics $350, Aquaponics $400.',
 'Prices locked Dec 9, 2026.', array['activity','course'], array[]::text[], '2026-12-19'),
('DEC-009','Hydroponic take-home kit can be its own line',
 'A take-home hydroponic kit may be sold as a separate line item (hydroponic garden kits are named elective equipment).',
 null, array['kit'], array['PEP-ELEC-02'], '2026-12-19'),
('DEC-010','Aquaponics in two forms',
 'Aquaponics Lab: the full system stays at the ranch. Aquaponics Course ($225): students take home the plant-growing components (grow bed, growing media, plumbing) — described as INCLUDED in the course price, not free. The family supplies and manages its own tank and live fish, and the description says so.',
 'Owner disagrees that an aquaponics tank is animal housing (fish serve as fertilizer); this structure avoids the question either way.', array['lab','course','kit'], array['PEP-PROH-01','PEP-PROH-02','PEP-LAB-01'], '2026-12-19'),
('DEC-011','Materials wording',
 'Replace the blanket "Materials included" with "All class materials provided" for every course. Hydroponics and Aquaponics keep their specific materials notes (DEC-008, DEC-010).',
 'No Step Up rule requires either wording; the requirement is accuracy (PEP-GEN-04).', array['course','activity','website','invoice'], array['PEP-GEN-04'], '2026-12-19'),
('DEC-012','Names last; Animal Husbandry',
 'Animal Care & Husbandry is renamed "Animal Husbandry" to match Step Up''s wording. All other course/activity names are settled LAST, after structure and requirements. Agents do not ask the owner about names before then.',
 null, array['all'], array['PEP-ELEC-01'], '2026-12-19'),
('DEC-013','Gardening stays separate',
 'Gardening and animal courses stay separate offerings. A season-long garden plot course (student tends own bed weekly, RRM tends it other days, half the harvest goes home) will be added; format and price are open (OPEN-003).',
 'Families interested only in gardening should not have to take animal content.', array['course','lab'], array[]::text[], '2026-12-19'),
('DEC-014','Field trips',
 'FFN/RRA runs field trips as an eligible HEIP. One per-student fee covering admission, instruction and transportation. Transport is never a separate or optional charge. A meal is never part of what the fee buys (if provided, it is free). Ranch field trips have no free lunch; picnic and pizza are paid add-ons on a separate transaction. Off-site trips start monthly. The owner adds trips herself in the back office (OPEN-010).',
 null, array['field_trip','add_on'], array['PEP-FT-01','PEP-FT-02','PEP-FT-03','PEP-PROH-03','PEP-PROH-04','PEP-PROH-05'], '2026-12-19'),
('DEC-015','Website and documents first; EMA registration second',
 'Eligibility comes from meeting PEP-HEIP-01, not registration. Fix the website and documents first; then register in EMA (optional, enables direct pay).',
 null, array['provider','website'], array['PEP-HEIP-01','PEP-HEIP-03','PEP-DOC-01'], '2026-12-19'),
('DEC-016','Kits sold by FFN',
 'FFN sells take-home kits (hydroponics, DIY mechanical, DIY electrical, woodworking, possible subscription kits). RRM Resources Inc. stays separate for now. Sourcing through RRM Resources and UBIT review are a later conversation (OPEN-018).',
 'Invoices must match the provider name on file; FFN is that provider.', array['kit','provider'], array['PEP-ELEC-02','PEP-KIT-01','PEP-GEN-02'], '2026-12-19'),
('DEC-017','Electives route on the back burner',
 'Use HEIP (activities, courses, labs, field trips) as the main route. The elective-provider route is a backup only.',
 null, array['elective'], array['PEP-ELEC-01'], '2026-12-19'),
('DEC-018','HEIP route and locked wording',
 'RRA/RBAP offerings use the HEIP tuition & fees route. Rebel Ranch Academy is the single HEIP; RBAP keeps its brand and its offerings run through RRA. Invoice/document wording: "Home Education Instructional Program tuition" — no variations.',
 'Decided Dec 9, 2026.', array['activity','course','invoice','provider'], array['PEP-HEIP-01','FL-STAT-01'], '2026-12-09'),
('DEC-019','FFN provides documents only',
 'FFN gives families the documents PEP requires. FFN does not instruct families on how to submit or process PEP requests.',
 'Decided Dec 9, 2026.', array['provider','website'], array['PEP-DOC-02','PEP-DOC-03'], '2026-12-09'),
('DEC-020','Integrity boundary',
 'Never fold the cost of a prohibited item into an eligible fee under another label. Every description must match what happens in the session and what the family receives. Test: if a Step Up reviewer watched the class and read the invoice, would they match?',
 null, array['all'], array['PEP-GEN-04','PEP-PROH-01','PEP-PROH-02','PEP-PROH-03'], '2026-12-19'),
('DEC-021','Money and brand on every payment surface',
 'Anywhere money is collected, state that funds go to Faith, Family & Nature Church, Inc. Taglines are never mixed: RRM/RBAP = "Faith, Family & Freedom"; FFN = "Faith, Family & Nature".',
 null, array['website','invoice'], array[]::text[], '2026-12-19')
on conflict (code) do nothing;

-- 4. Open items -----------------------------------------------------------------
insert into rrm_operations.compliance_open_items (code, title, detail, kind, waiting_on, priority)
values
('OPEN-001','Explore price per child','Explore is a public activity (DEC-006). Price not yet set.','owner_choice','owner',2),
('OPEN-002','Lab fee prices','Standalone lab fees for Hydroponics, Aquaponics and Solar (DEC-007). Solar lab not yet priced.','owner_choice','owner',2),
('OPEN-003','Garden plot course format and price','Course, lab, or both; price. Owner will work this through separately (DEC-013).','owner_choice','owner',3),
('OPEN-004','Hydroponic take-home kit','Price and bill of materials for the separate kit line (DEC-009).','owner_choice','owner',3),
('OPEN-005','Aquaponics course take-home component list','Exact plant-side components included and the course wording (DEC-010).','document','agent',3),
('OPEN-006','Course and activity names','Settle last, after structure and requirements (DEC-012).','owner_choice','owner',5),
('OPEN-007','People snacks','Owner may later offer basic snacks; none for now (DEC-005).','owner_choice','owner',5),
('OPEN-008','Free extras for Explore and Learn','Left open by owner.','owner_choice','owner',4),
('OPEN-009','Field trip destinations','Springs first; owner will add trips herself once OPEN-010 is built.','owner_choice','owner',3),
('OPEN-010','Back office: Field Trips tab','Owner adds trips: destination, date, lesson objective, per-student fee (admission + instruction + transport), spots, photos, publish switch. Published trips show on the website, take bookings, and feed the fee schedule.','build','agent',2),
('OPEN-011','Catalog categories in Supabase','Add level, internal PEP tag and invoice wording to offerings; add Explore (needs a schema change: offerings currently require a course subject); add standalone lab-fee offerings.','build','agent',1),
('OPEN-012','Regenerate fee schedule and course descriptions','Record 32 in public.pep_service_provider_info (2026-11-17) is stale: wrong intro prices ($89/$189/$239), 1-hour sessions, "From Farm to Food", an internal agent note inside the Soil/Water description, "materials included", "enrichment" wording, RBAP named as the program. Rebuild from live data after OPEN-011; produce PDFs.','document','agent',1),
('OPEN-013','Website update','One public catalog with levels; "All class materials provided"; PEP note only on eligible items; sponsorship links must say funds go to Faith, Family & Nature Church, Inc.','build','agent',2),
('OPEN-014','Zoho items','The 12 Zoho course items still carry "Materials included"; confirm prices match DEC-008; add new items as offerings are added.','verify','agent',2),
('OPEN-015','Participation agreement and legal name','Owner signs the HEIP Participation Agreement. Verify legal name punctuation and business vs. class address against Sunbiz (doc N26000005298) before EMA.','verify','owner',2),
('OPEN-016','EMA registration','After website and documents are done (DEC-015).','owner_choice','owner',3),
('OPEN-017','Materials list check','Owner''s materials list to be checked against the rules register.','verify','owner',3),
('OPEN-018','Kit sourcing and RRM Resources Inc.','Sourcing through RRM Resources Inc.; UBIT check on kit sales (not yet researched).','research','agent',4),
('OPEN-019','Back office: compliance register screen','Owner view/edit of rules, decisions and open items in back-office.html.','build','agent',3)
on conflict (code) do nothing;

-- 5. Agent procedures -------------------------------------------------------------
insert into rrm_operations.agent_procedures (code, title, applies_when, body)
values
('PROC-COMP-01','Offering and wording compliance check',
 'Any new or changed offering, price, kit, lab, field trip, add-on, course/activity description, invoice wording, or website text that touches money or PEP.',
$proc$
# PROC-COMP-01 — Offering and wording compliance check

Purpose: the owner sends an idea; you check it against the rules and her past decisions and return something
finished for her to review. Do NOT ask the owner anything the register already answers.

## 1. Load the register (always first)
```sql
select code, title, decision from rrm_operations.compliance_decisions where status = 'locked' order by code;
select code, topic, effect, applies_to, quote, meaning, checked_on, status from rrm_operations.compliance_rules
  where status <> 'superseded' order by code;
select code, title, kind, waiting_on, status from rrm_operations.compliance_open_items
  where status in ('open','in_progress') order by priority, code;
```
Decisions override your own preferences. If a decision conflicts with a rule, stop and flag it to the owner with the
rule code and quote — do not silently pick one.

## 2. Classify the idea
- Offering type: activity | course | lab | kit | field_trip | add_on | private_reservation.
- Internal PEP tag: heip_activity | heip_course | lab_fee | field_trip_fee | elective_equipment | subscription_kit | none.
- Filter rules where `applies_to` contains the type or 'all'.

## 3. Check, in this order
1. Prohibited (effect = 'prohibited'): live animals, animal housing/food, food & beverage, transportation as a charge,
   group admissions, souvenirs, home improvements, digital devices. Anything prohibited is sold as a separate
   non-PEP transaction or not at all — never folded into an eligible price.
2. Conditions and documentation: per-student pricing, invoice contents (PEP-DOC-02, PEP-DOC-04), field trip rules.
3. Integrity (DEC-020, PEP-GEN-04): description matches delivery; same price for everyone (DEC-002);
   "free" only if free to everyone with no cost built in (DEC-004), otherwise "included".
4. Brand and money (DEC-021): funds go to Faith, Family & Nature Church, Inc.; taglines never mixed.
5. Website (DEC-001): public offering; PEP shown only as a small "PEP families welcome" note on eligible items.

## 4. Keep sources current
- If a rule's `checked_on` is older than 90 days, the school year changed, or the rule has a note saying it is a
  summary, re-open the `source_url`, confirm the quote, and update `checked_on`, `checked_by`, `source_revision`.
- Also check https://www.stepupforstudents.org/policy-changelog/ (Step Up says it overrides the handbook/guide).
- If the source changed: set the old rule `status='superseded'`, insert the new rule, and set `superseded_by`.
- Quotes: verbatim, 400 characters max, with the section name. Never invent a rule or a quote.

## 5. Decide what to ask the owner
Ask ONLY genuine business choices the register cannot answer (a price, whether to offer something at all).
Never ask about names before structure is finished (DEC-012). Never ask about wording a rule or decision settles.
Log anything still undecided as an open item so it does not block other work:
```sql
insert into rrm_operations.compliance_open_items (code, title, detail, kind, waiting_on, priority)
values ('OPEN-0NN', '…', '…', 'owner_choice', 'owner', 3);
```

## 6. Deliver
Return a draft with: what it is, its type and PEP tag, the price line(s) as they would appear on an invoice, the
rule and decision codes it relies on, and any open items created. Store work-in-progress in Supabase.

## 7. Record outcomes only with the owner's approval
- New decision: insert into compliance_decisions with the next DEC number, the date, and the rule codes.
- Changed decision: insert the new one and set the old one `status='superseded'`, `superseded_by`.
- Closed item: set `status='done'`, `closed_on`, `resolution_note` (and `resolved_by_decision` if any).

## 8. Never
- Never call anything submitted, approved, registered or live without end-to-end evidence.
- Never publish, submit to Step Up/EMA, or change live prices without the owner's explicit go-ahead.
- Never store private identifiers (bank details, signed agreements) in these tables.
$proc$)
on conflict (code) do nothing;
