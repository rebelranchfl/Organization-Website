# RRM Back Office — operations board and labor confirmations

**Status:** Private internal system (not public website). Register items RR-06, RR-07, RR-08, RR-23.
**Page:** `back-office.html` (noindex, not linked from public pages). **Script:** `assets/js/back-office/board.js`. **Styles:** `assets/css/back-office.css`.
**Database:** Supabase schema `rrm_operations` (never exposed to the API). The page calls only the `public.rrm_bo_*` functions, which check the signed-in account server-side.
**Migration:** `supabase/migrations/20261212160000_rrm_back_office_confirmations.sql`.

## Owner rules this system enforces (in the database, not only the page)
- Planned minutes never become actual labor. A task is completed only by confirmed labor entries with real start and end times (`task_guard` trigger rejects any other path).
- Only linked people with `can_confirm` (the owner and Amber) can confirm, mark not done, void, or review temporary care. Links live in `rrm_operations.person_accounts`; the owner links Amber in Settings after she creates an account.
- No backdating: the server sets `recorded_at`; entries must end no later than now, start within the last 7 days, and not before the task's scheduled date (both date limits are off during build mode, see below). Late recordings (over 48 h) are flagged in reports. Entries prefilled from the plan and confirmed unchanged are flagged too.
- Overlap detection: one person cannot have two confirmed entries at the same time (blocked with a clear message).
- Labor entries are append-only. Corrections are "void with a reason", never edit or delete.
- Audit history (`audit_events`) cannot be updated, deleted or truncated, records the signed-in person, and is SHA-256 hash-chained.
- Audit fingerprint (anchor) saved once a day at 00:20 ET (owner decision 12 Dec 2026). `rrm_operations.verify_audit_chain()` checks it; the monthly report shows the result.
- Rotation baselines use the date the work actually happened (`tasks.actual_date`), and the generator and board use the same baseline.
- One card per rotation on the board; temporary-care reviews and a missed nightly run appear as attention cards.
- The nightly job retries each hour until 4 AM Eastern.

## Screen standards (owner decision 2026-12-24: these apply to every tab and every new back office screen)
Shared code: `assets/js/back-office/ui.js`. Do not write tab-specific versions.
1. **Long lists are grouped by category, with a count, and collapsed** (`group`, `groupBy`). Repeats of the same item become one line that opens. Only what needs attention starts open.
2. **One tap saves.** Primary action first ("Done"). No required reasons, times or confirmations on tasks. Offer **Undo** instead of "are you sure" (`notice` with an action). Permanent deletion is the exception and asks once.
3. **One flag control**, not several checkboxes: Needs attention, Problem, Escalate, with an optional note.
4. **Pop-ups close when you click outside them** or press Escape. If something was typed, the message offers "Open it again".
5. **Dates are chosen on the calendar** (`calendar`), with the relevant dates marked. Tapping a day saves.
6. **Details stay available but out of the way**, under "More".
7. Status is always a written label as well as a colour; tap targets are at least 40 px.

### Quick actions
- `rrm_bo_done` closes a task without hours; for a rotation it saves the move date (today, or the day tapped). `rrm_bo_undo` reverses it. `rrm_bo_flag`, `rrm_bo_reschedule`, `rrm_bo_rotation_log`, `rrm_bo_reminder_move`, `rrm_bo_log_done` support the board. A flagged task is never closed automatically. Escalate moves a card to the top in red; it does not send a message.
- Migration: `20261224160000_rrm_back_office_quick_actions.sql`.

### Site photos
- Every photo on the public pages listed in `assets/js/back-office/site-photos-admin.js` can be replaced in the Site Photos tab. The tab reads each page to find its pictures, so new pictures appear by themselves; a **new page** must be added to `PAGES` and load `assets/js/site-image-swap.js`.
- Keys are made from page + file name (`imageKey`), stored in `public.site_photos.spot` as `img-…`. Renaming an image file orphans its replacement. Logos, icons and drawings are never listed. Uploads are trimmed to the original's shape so layouts hold.

## Normal days, bulk actions and extra time (owner decision 2026-12-24)
- **Build mode** (`rrm_operations.system_mode`) is on until the owner turns it off in Settings. While on, the 7-day limits and "not before the task date" rules do not apply. Entries still carry their real recorded time.
- Service hours (`rrm_operations.service_hours`, owner edits in Settings): ranch operations 6 AM to 6 PM; admin and specialty services (computer, accounting, HR) 9 AM to 5 PM; animal care on site 24 hours; animal security (cameras and people on site) 24/7. All 7 days a week.
- **Coverage** (`rrm_operations.coverage`, kind `standing`): animal care and security are logged automatically, one row per day after midnight. Coverage is the owner's standing statement. It is not labor, names no person and is not camera evidence. Gaps can be recorded from the Monthly Report.
- A normal day needs no sign-off; people record what was different.
- Task status `standard`, shown as "normal operations": routine work treated as done in normal hours. It is **not** a labor record. It has no person, times or actual minutes and never adds to confirmed hours; the monthly report shows it separately. `closed_by` is empty when the system closed it.
- `rrm_close_normal_days` (hourly at :10) closes daily chores from earlier days, from `auto_from` forward (set to the oldest open task at launch, by owner instruction), and logs coverage. Anything marked `exception`, including reopened tasks, waits for a person.
- Today tab: filter by chore or day, select one, a day or all shown, then **Ran as normal**, **Enter times** or **Did not happen**. Each bulk action saves everything or nothing.
- Pig and duck rotations never close in bulk or automatically. **Done**, or a day tapped on the calendar, saves the real date, which sets the next deadline without recording hours.
- **Log extra work** creates a one-off task; start and end times are optional. The report counts minutes outside the hours of that type of work, using the hours in force when the report is run.
- **Editing:** Edit a time entry (the old version is voided and kept), Reopen a closed task, Edit task (one day), and add, edit or pause chores and rotations in Settings.
- The overlap check, no-future-hours rule and audit chain are unchanged.
- Migration: `20261224140000_rrm_back_office_normal_days_and_bulk.sql` (applied to production in three parts, `rrm_back_office_normal_days_1` to `_3`).

## Organization records (added 2026-12-19)
- **Records** tab (owner/admin only) on `back-office.html`, script `assets/js/back-office/records.js`: upload, open, edit, re-file, review agent-flagged items, archive/restore, permanent delete (title must be typed).
- Private bucket `org-records`; index `rrm_operations.org_records` (audited). Files are never moved; folders are the record's category.
- Agents upload and read through the `org-records-intake` Edge Function with one-time passes from `rrm_operations.agent_records_pass`, and file with `rrm_operations.agent_file_record`. Full procedure: `docs/rrm-back-office/org-records-agent-procedure.md`.
- Migrations: `20261219180000_rrm_org_records.sql`, `20261219183000_rrm_org_records_agent_intake.sql`.

## Invoices and receipts (added 2026-12-23)
- **Invoices & Receipts** tab (owner/admin only), script `assets/js/back-office/billing.js`, styles `assets/css/billing.css`. FFN letterhead, no mailing address, Tax ID hidden unless turned on for one document.
- Tables `rrm_operations.billing_documents` (audited) and `rrm_operations.billing_settings`; the page uses only `public.rrm_bo_billing_*`. Documents are voided with a reason and restored, never deleted.
- Labels use standard accounting terms; the owner can reword every label and add fields and sections per document or for all new documents.
- Zoho Books stays the official books. Nothing here posts to Zoho.
- Owner direction 2026-12-23: class invoices do not need the class location line. It was never a 2026-27 PEP requirement, so it is not built in; it can be added as a field.
- **Items and prices:** owner-managed items in `rrm_operations.billing_items` (audited), first loaded from Zoho Books on 2026-12-23. Courses and workshops are read live from `public.rbap_offerings`, never copied, so there is one price list (current source: DEC-028).
- **Website sync:** program choices (active offerings, published field trips, picnic, add-on, pizza) are re-read whenever a document or the list opens. A line that no longer matches the website shows a notice with a one-tap update; it is never changed silently.
- **Email:** Edge Function `billing-email` (owner sign-in required, Resend, from noreply@rebelranchministries.org, replies to the letterhead email). Every attempt is kept in `billing_documents.emails`.
- **Name:** documents use the state-registered name, Faith Family & Nature Church, Inc. (no comma after Faith). The tagline keeps its comma.
- **Processing cost:** `settings.markup` (3%) is built into the price of every saved item and never printed as a fee. Stored item prices stay before the markup. Website programs are not marked up here: their published price must change on the website first.
- **Sales tax:** new documents use the home location and the rate in force on the document date (Gilchrist 7%, 8% from 2027-01-01); charged only on lines marked Taxable, after the discount. Owner edits the locations and rates. FFN holds no Consumer's Certificate of Exemption (DR-14) as of 2026-12-23.
- Migrations: `20261223170000_rrm_back_office_billing.sql`, `20261223190000_rrm_back_office_billing_items.sql`, `20261223210000_rrm_back_office_billing_email_tax.sql`, `20261223230000_rrm_back_office_billing_picnic_tax.sql`.

## Switched off means off the website (owner rule 2026-12-24)
Anything turned off in the back office does not show on the website, and comes back by itself when it is turned on.
- One shared script, `assets/js/offer-visibility.js`. Mark anything that advertises an offering with `data-offer="picnic"`, `"visit"`, `"level:explore|learn|hands_on|lab"` or `"offering:<id>"`. If it is off when you write it, add `hidden` too, so it never flashes up.
- Links to `book.html?type=<slug>` hide by themselves while that booking type is off.
- A whole page can follow a switch: `data-page-offer="visit"` on `<body>`. While it is off, visitors see "Coming soon" and a signed-in administrator still sees the page. The Experiences page works this way. It keeps an unfinished page out of sight; it is not a security lock.
- Any new card, button, price or sentence that sells an offering must be marked. Never mention an offering inside a sentence about something else: it cannot be switched off there.
- Switches: Booking admin > Picnic & Groups (Private Picnic, Pig Adventures), each course or offering's "Shown" setting, and Booking types.
- PayPal links (gift certificates) are hidden here, but the PayPal button itself can only be closed in PayPal.

## Projects (proposed 2026-12-28)
- Project cards group the existing `public.ops_backlog` rows by `area`, with counts of recorded actions, next open action, waiting/blocked reason and collapsed completed actions. Counts are not project-wide percentage or labor.
- Owner/admin-only Projects tab reads and writes through `rrm_bo_projects_list` and `rrm_bo_projects_save` (security invoker; existing admin RLS plus linked back-office user check). No new task table, no automatic closure, no deletion or changes to labor minutes. A concurrent edit must be refreshed instead of overwritten.
- Add a project by entering its name and first action. Only those two fields are required; details, assignment and status are under More. Done is one tap with Undo. No new due-date field (the current backlog has none). Existing backlog rows remain authoritative.
- The FFN Property & Capital Expansion action group was seeded in Supabase on 2026-12-28. Strategy evidence is in rrm_operations.documents #38–45, #50, #53, #55–57. The Projects tab requires migration and branch review/approval before release. Current backlog has no immutable mutation history; this change does not change or replace the separate labor audit.
- AI-Agent: ChatGPT · Session: FFN property and capital expansion (2026-12-28).

## Lean Six Sigma sweep
The owner asked on 2026-12-24 for a full sweep of the back office by another agent. The assignment, current facts, strategy and guardrails are in the Master Handoff Register in Supabase, key `back_office_lean_six_sigma_sweep_2026_12_24` (owner copy: https://claude.ai/artifact/2bvHDaDQgnS2zFE4RV58Cj)

## Known limits
- A database superuser can still disable triggers; the hash chain makes such tampering detectable, not impossible.
- Independent verification is done by a separate agent (owner rule). The builder does not certify this system.
