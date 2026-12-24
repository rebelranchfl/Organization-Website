-- PEP fee schedule (owner 2026-12-24: "ensure we have our labs and documents needed for PEP approval, the fee tuition").
-- Science Lab (Lab Membership, DEC-028) goes on the website's Tuition & Fee Schedule; PEP's term "science lab fee"
-- (PEP Purchasing Guide 2026-27, Lab Fees & Materials). Science only, not combined with math (owner 2026-12-23).
-- Fee-schedule note follows DEC-011 ("All class materials provided"); the "excludes live fish" footnote is hidden
-- because DEC-028 makes fish program-owned and never charged.
-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
update public.rbap_offerings
   set active = true, title = 'Science Lab', short_label = 'Science Lab, monthly',
       format = 'Weekly lab visit, billed monthly',
       invoice_wording = 'Science lab fee — monthly lab membership (hydroponics and aquaponics)'
 where kind = 'lab' and title = 'Lab Membership';
update public.rbap_copy set value = 'Per student. All class materials provided.' where key = 'tuition_note';
update public.rbap_copy set hidden = true where key = 'tuition_footnote';
