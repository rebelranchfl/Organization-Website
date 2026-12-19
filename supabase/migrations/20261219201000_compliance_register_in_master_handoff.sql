-- Point the Master Handoff Register at the compliance register so every agent finds it from one place.
-- AI-Agent: Claude (claude-opus-5-5) · Session: PEP/HEIP structure for RBAP & RRA offerings (2026-12-19)
-- Owner direction 2026-12-19: "I would like all agents to point in the same direction" — the owner tells agents
-- only "start with the Master Handoff Register in Supabase"; from there they must reach the compliance register.
-- Register entries must link to exactly one source row, so this adds one rrm_operations.documents row (the source
-- text; number assigned by the table) and a register entry that links to it, routed to the covered domains.

with doc as (
insert into rrm_operations.documents (title, body)
select
 'Compliance register — PEP rules, owner decisions, open items (read before any offering, price, wording, kit, lab or field trip work)',
$doc$Written by Claude (claude-opus-5-5), session "PEP/HEIP structure for RBAP & RRA offerings", 2026-12-19. Owner direction: agents cross-reference ideas against the rules and the owner's decisions and bring back finished work for review, instead of asking the owner questions the register already answers.

LIVE IN PRODUCTION (migration rrm_compliance_register, repo PR #165):
- rrm_operations.compliance_rules — sourced rules (Step Up 2026-27 PEP Purchasing Guide, PEP Family Handbook, Provider Handbook, HEIP External Guide, Summary of Changes, Fla. Stat. 1002.395). Each row: exact short quote, source URL, section, revision, plain meaning, effect (allowed / prohibited / condition / documentation / pre_auth / conflict / info), offering types it applies to, date checked.
- rrm_operations.compliance_decisions — the owner's locked decisions (DEC-###). Decisions control over agent preferences.
- rrm_operations.compliance_open_items — what is still undecided or unbuilt (OPEN-###), with who it waits on.
- rrm_operations.agent_procedures — PROC-COMP-01 "Offering and wording compliance check": the steps every agent follows.

HOW TO USE:
1. Run PROC-COMP-01: select body from rrm_operations.agent_procedures where code = 'PROC-COMP-01';
2. Load locked decisions, active rules and open items exactly as the procedure says.
3. Ask the owner only genuine business choices (a price, whether to offer something). Never ask about wording a rule or decision already settles; never ask about course/activity names until structure is finished (DEC-012). Log anything undecided as an open item.
4. Record new decisions only after the owner approves; supersede, never overwrite.

SCOPE: RRM / RBAP / Rebel Ranch Academy offerings for the public and for PEP families — activities, courses, labs, take-home kits, field trips, add-ons, private reservations, invoices, and website wording that touches money or PEP. Provider of record: Faith, Family & Nature Church, Inc.

LIMITS: This record creates no authority to publish, submit to Step Up/EMA, sign, change live prices, or claim approval. The register tables are private (RLS on, no website access); agents use their database connection.$doc$
where not exists (select 1 from church_research.master_handoff_register where handoff_key = 'compliance_register_pep_v1')
returning id
)
insert into church_research.master_handoff_register
  (handoff_key, title, functional_area, purpose, entry_kind, lifecycle, version_no, authority_limit, expected_output,
   verification_criteria, approval_state, applicable_entities, universal, operations_document_id)
select
  'compliance_register_pep_v1',
  'Compliance register — PEP rules, owner decisions, open items (PROC-COMP-01)',
  'compliance',
  'Check every offering, price, kit, lab, field trip, add-on, invoice line or money-related website wording against sourced PEP rules and the owner''s locked decisions before bringing it to the owner.',
  'procedure', 'active', 1,
  'No authority to publish, submit to Step Up/EMA, sign, change live prices, or claim approval. Owner approves new decisions.',
  'A finished draft classified by offering type and internal PEP tag, with invoice line(s), the rule and decision codes relied on, and any new open items logged.',
  'Every claim traces to a rule code (with current checked_on) or a decision code; rules older than 90 days re-checked against source_url; no question to the owner that the register answers.',
  'owner_directive', array['verify_actual_entity'], false, doc.id
from doc;

insert into church_research.master_handoff_routes (domain, handoff_key, rationale)
values
 ('heip','compliance_register_pep_v1','PEP/HEIP rules, documents and invoice requirements'),
 ('compliance','compliance_register_pep_v1','Sourced Step Up rules and integrity boundary'),
 ('education','compliance_register_pep_v1','Activities, courses and labs offered to families'),
 ('experiences','compliance_register_pep_v1','Ranch experiences, field trips, picnic and add-ons'),
 ('commerce','compliance_register_pep_v1','Pricing, free vs included, separate transactions, kits'),
 ('website','compliance_register_pep_v1','Public catalog wording and PEP note rules')
on conflict do nothing;
