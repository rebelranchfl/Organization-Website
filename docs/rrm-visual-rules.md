# Rebel Ranch Ministries Visual Rules

**Status:** Approved and locked  
**Version:** 2.7 (2026-12-23: site-wide carousel and transition standards for every program; mobile card rule)
**Current rollout:** Phase 1 public surfaces plus the owner-approved Programs Hub extension (`programs.html`). This governs which pages receive the current RRM public styling and structural rebuilds; it does not restrict which already-approved program pages may be linked as destinations.  
**Authority:** This document supersedes conflicting public-site surface guidance in `brand-guide.md` and `site-design-system.md`.

Every agent must read this document before starting visual, layout, or public-page work. If a requested project or target does not comply with these rules, raise a flag and identify the conflict before changing files.

## Phase 1 boundary and approved Programs Hub extension

- Phase 1 applies to `index.html`, `align-interest.html`, `business-request.html`, `support-supplies-interest.html`, `contact.html`, `support.html`, and `academy-learning-interest.html` (added 2026-08-05: `support.html` was reconnected to the shared header/footer shell and given a "cost behind the help" section per owner request; added 2026-08-21: `academy-learning-interest.html` was reconnected to the shared header/footer shell and rewritten to lead with curiosity instead of disclaimers).
- **Owner-approved extension — 2026-08-25:** `programs.html` is an approved main Rebel Ranch Ministries public surface. It uses the same page frame, hero, section-divider, card, action, spacing, shared-shell, and accessibility rules in this document. This approval does not authorize migration or redesign of any other program page.
- `programs.html` is the permanent public explanation and routing hub for the RRM program ecosystem. The homepage may remain the changing front door for current activity, launches, featured work, and participation paths.
- Roots, Boots & Animal Poops and Rebel Ranch Rescue may be represented as anchored sections on `programs.html` until separate program pages are explicitly approved and built. Do not invent dead routes or placeholder destination pages.
- Do not migrate, restyle, or otherwise change any other repository page as part of this extension.
- Creation Station has an intentionally separate visual system. Do not touch Creation Station files, pages, or components unless the user gives separate, explicit authorization.
- Rebel Ranch Local (Marketplace) has its own intentionally separate, locked visual system — see `docs/rebel-ranch-local/brand/visual-rules.md`. This document does not govern `marketplace.html`, `marketplace-seller-page.html`, `marketplace-seller-dashboard.html`, or any other RRL/Marketplace page; those follow RRL's own tokens (`assets/css/rebel-ranch-local.css`) and brand guide (`marketing/social-media/rebel-ranch-marketplace/brand/BRAND.md`), not RRM's forest-green/gold system.
- Future rules will be applied in later phases. Approval of `programs.html` never grants permission to perform a site-wide conversion.

## Page frame and colors

- The current approved RRM page background is one consistent forest green: `#204227`.
- Black `#050806` remains reserved for the shared header and footer.
- The compact shared footer keeps the RRM identity, Contact, Privacy Policy, Legal Disclosures, social links, and the Faith, Family & Nature Church, Inc. copyright. The program-relationship sentence belongs on the Legal Disclosures page rather than repeating in every footer.
- Primary headings use cream `#F0EDD8`.
- Body text on green surfaces uses `#D7D1B3`.
- Small labels and approved highlights use bright gold `#EF9F27`.
- Titles are one color (owner, 2026-12-26, DEC-055). Red action buttons use the single approved red `#7A1E1E`. Do not substitute lighter, pinker, darker, or gradient red variants.
- Do not introduce another surface color or gradient without approval.

## Hero

- An approved RRM public page that has a hero uses `linear-gradient(180deg, #1D4024 0%, #122A18 100%)` across the full section width.
- The hero fade begins below the black header and continues to the first section handoff.
- The fade belongs to the section itself. Do not show it as a bordered, rounded, floating, or container-shaped rectangle.
- Preserve the established inner content width and responsive spacing.

## Sections and dividers

- Sections tell the story and remain visually open. Do not put explanatory copy in decorative boxes or nest boxes inside boxes.
- Every major section handoff uses a full-width, `1px` green line: `rgba(151, 196, 89, .62)`.
- A centered `3px` gold accent (`#EF9F27` fading to transparent) sits over that line. It is no wider than `min(10rem, 28vw)`.
- Do not use unrelated internal green rules between content blocks.

### Emotional anchor heading

- The centered cream heading with short gold rules on both sides is an emotional anchor, not the standard section divider.
- Reserve it for one high-impact invitation, commitment, or closing moment per page, such as **Join the Rebellion**. Additional uses require owner approval.
- Place the emotional anchor after the standard section-boundary divider and before the section's primary image. Supporting eyebrow and message copy follow the image.
- Do not convert routine section headings to this treatment or roll it across existing pages without explicit page-by-page approval. Its impact depends on being rare.

## Cards and forms

- Cards are reserved for services, paths, programs, and real choices.
- Approved RRM card and form surfaces use `linear-gradient(180deg, #1D4024 0%, #122A18 100%)`.
- Standard card structure remains a `1px solid #284A29` border, a `3px` `#C17F24` to `#97C459` top accent, `20px` corners, and `24px` padding.
- RRM forms use one shared style, `rrm-form-card` and `rrm-form` in `assets/css/public-surface.css` (owner, 2026-12-26, DEC-058). Long forms show one short step at a time with `data-steps` and `assets/js/rrm-step-form.js`. Program-branded pages keep their own form colors.
- All approved RRM cards use the same surface fade unless an owner-approved program-specific rule explicitly says otherwise.
- Card-shadow treatment is intentionally deferred pending visual review; do not change it as part of this standard.

### Card content standard (owner decision 2026-12-20)

Everything inside a card is centered: mark, title, words, and button (owner, 2026-12-26, DEC-060).

Cards that sit side by side as choices (paths, programs, offerings) must be built the same way. A card that is missing a part, or adds an extra part, fails.

1. **Mark** — on the home page's Find Your Path row, always the RRM icon, never a program logo (owner, 2026-12-26, DEC-058). Elsewhere, the destination program's approved logo (or the approved RRM icon when the card is not a program), in the same size and position on every card in the row. Program logos are logos, not icons: the RRM icon-system color rule does not apply to them, but they keep their exact approved files and are never recolored, redrawn or cropped (see `brand-guide.md`).
2. **Title** — short, using the card heading size.
3. **One-line description — required on every card.** One sentence, about 15 words or fewer. No card in a row may be missing it.
4. **One action button** — its label says what happens next and does not repeat the title (for example "See Experiences", not a second "Catch a Break").

Not allowed on choice cards: eyebrow labels above the title, multi-sentence paragraphs, lists, prices on home-page path cards, or extra buttons. Longer explanations belong on the page the card links to.

- Every card in a row uses the same RRM card surface, border, top accent, radius and padding, even when the cards lead to programs with their own brands. The program is shown by its logo, not by changing the card's colors, unless the owner approves a specific exception.
- Cards in one row are the same height; buttons line up along the bottom.
- RRM pages must use the shared `.card.rrm-choice-card` styles in `assets/css/public-surface.css` (added 2026-12-20). Do not write one-off card styles inside a page. If the shared styles are missing something a page needs, add it to the shared file so every page gets it.

## Responsive behavior (owner decision 2026-12-20)

Every RRM public page must adapt automatically to any screen size, and keep adapting while a window is resized, with no reload.

- **Fluid at every width from 320px to 1920px**, not only at a few test sizes. Nothing may depend on the size the page was first opened at.
- Use flexible layouts (CSS grid/flex, percentages, `min()`, `clamp()`, `aspect-ratio`). Do not use fixed pixel widths for content areas, cards or images. Do not use JavaScript to set sizes once on page load.
- No sideways scrolling at any width. Text never overflows or is cut off. Images keep their shape (`aspect-ratio` with `object-fit: cover` and a set focal point) and are never stretched.
- Columns step down naturally: cards in a row go from several columns on wide screens to one column on phones, and stay equal height within a row.
- Buttons and other tap targets are at least 44×44px on phones.
- **Required check before any page change is called done:** screenshots at 360, 390, 768, 1024, 1280 and 1440px wide, plus a live resize check — open the page wide, drag the window narrow and back, and confirm the layout follows without breaking, overlapping or leaving gaps. This adds to the phone and desktop checks in `site-design-system.md` section 10.

## Carousels (owner decision 2026-12-20)

**Applies to every page and every program on the website** (RRM, Rebel Ranch Academy, Roots, Boots & Animal Poops, Creation Station and all others). Programs keep their own colors and card styling; how a carousel moves, how it is laid out and where its arrows sit are the same everywhere. Carousels follow the card content standard above.

- **Mobile card rule (owner decision 2026-12-23):** on a phone, any group of two or more cards side by side (choices, offerings, programs, skills, steps) must use the shared carousel. Cards are never stacked one under another on phones. This keeps phone pages short.

- **Phone (owner decision 2026-12-26, DEC-056):** one full card shows at a time, centered, with the same space on both sides and no slice of the next card. The arrows under the cards show there is more. Cards snap to the center when swiped (`scroll-snap`).
- **Tablet:** about two and a half cards show.
- **Desktop:** when the cards fit, show them all in a grid with no sliding. When they do not fit, show previous/next arrow buttons; arrows hide or disable at the ends.
- Card width is set by the screen width and recalculates live as the window changes size (see Responsive behavior). Never fixed card widths.
- All cards in a carousel are the same height.
- No automatic sliding. Visitors move it themselves.
- Works by swipe, mouse/trackpad scroll, arrow buttons and keyboard (Tab to each card; arrow buttons are real buttons with labels). Nothing important is reachable only by swiping.
- **Arrows are identical on every page:** round 48px buttons, centered under the cards, 12px apart, left arrow then right arrow, faded at the ends, shown only when the row overflows. A program changes only four colors (`--carousel-btn-bg`, `--carousel-btn-fg`, `--carousel-btn-border`, `--carousel-btn-focus`). No page may restyle, move or resize the arrows, add counters, or add position dots.
- Cards in a sliding row have no drop shadow (a shadow is cut off by the sliding row and shows as a dark box).
- Uses the one shared carousel: layout in `assets/css/rrm-carousel.css` and behavior in `assets/js/rrm-carousel.js` (added 2026-12-20). They hold layout and motion only, so any program brand can use them and style its own cards and buttons. No page-specific carousel code.

## Motion and animation (owner decision 2026-12-20)

Animation is allowed when it helps the message (for example a headline that cycles, comparison pairs that change, cards that slide). Every animation must follow these rules.

- **Short or stoppable.** Anything that moves on its own must finish within about 5 seconds and then stay still, or have a clearly visible pause/stop control (accessibility requirement). Preferred: play once, then rest on the final state. Example: the Experiences headline cycles "Find your peace." → "Catch your break." → "Reconnect with what matters." once and stops on the last line.
- **A designed still version is required.** Visitors whose phone or computer is set to reduce motion (the `prefers-reduced-motion` setting) must see a complete, intentional, finished-looking version, never a frozen or half-finished animation. For each animation, define and check what that still version shows:
  - cycling headline → the final line, with its final image, fully composed;
  - changing comparison pairs → every pair shown at once as a clean list, both sides visible;
  - carousels → same cards and controls, moving without the sliding effect.
- **Readable at every moment.** Text over a changing image keeps enough contrast in every frame (use a dark fade behind text). No frame may show overlapping or half-visible words.
- **Works with no animation at all.** If scripts fail to load, the page still shows the final still version, not an empty space.
- **Required check before any animated section is called done:** screenshots of the animated version (start, middle, end) and of the reduced-motion version at phone and desktop widths, plus confirmation that the animation stops or can be stopped. Because still screenshots cannot show movement, the owner also gets a short screen recording of every animated section before approval.

### Transition standard (owner decision 2026-12-23)

Every transition on the site, in every program, uses the same professional system rather than one-off timing. It follows the Material Design 3 easing-and-duration system and the W3C accessibility guidance on motion (WCAG 2.2.2 Pause, Stop, Hide; 2.3.3 Animation from Interactions).

- **One shared timing file:** `assets/css/rrm-motion.css`. Pages use its variables; they never type their own durations or curves.
  - `--rrm-motion-fast` (150ms): hover, button press, small state changes.
  - `--rrm-motion-medium` (300ms): cards, menus, carousel snaps.
  - `--rrm-motion-slow` (600ms): content changing in place (headline photos, walk-in/walk-out pairs).
  - `--rrm-ease-standard` for things changing on screen, `--rrm-ease-enter` for things appearing, `--rrm-ease-exit` for things leaving.
- **Animate only fading (opacity) and moving/scaling (transform).** Never animate size, position in the layout, or color of large areas: those make pages jump and stutter on phones.
- **Content reveals are triggered by scrolling,** one item at a time as it comes into view (the walk-in/walk-out pairs), not on a timer, so visitors control the pace.
- **The visitor's reduce-motion setting turns every animation off** site-wide through the shared file, showing the finished still version.
- **Nothing moves the layout while it animates.** Space for the longest headline line, every photo frame and every card is reserved before the animation starts.

## Actions and program routing

- Primary buttons use `#C17F24` to `#7B4B13` with cream text.
- Supporting buttons use `#28502F`, a `#4A7C59` border, and cream text.
- Full pill radius is reserved for real clickable controls. Non-interactive labels, status text, or informational elements must not use pill styling.
- Homepage and Programs Hub program/action links may point to forms, internal anchors, the approved direct PayPal destination, or approved live program entry pages.
- A program card may link to more than one page within an already-approved program as long as every destination is an existing, approved page — never a newly invented or unapproved one.
- Rebel Ranch Academy's live program destination is `rebel-ranch-academy.html` on the main site (owner decision 2026-09-28: one website, one login). Academy links must point there. The old `academy.rebelranchministries.org` address forwards to the matching main-site page. The older `academy.html` file is intentionally unchanged and on hold for a later content review; it is not the general public Academy destination. Do not redirect, delete, or edit `academy.html` without separate owner approval.
- `programs.html` is the canonical RRM program overview. The shared-header Programs control must provide a route to `programs.html` while retaining direct navigation to approved programs.
- Roots, Boots & Animal Poops routes to its approved standalone landing page at `roots-boots-animal-poops.html`. Rebel Ranch Rescue continues to route to `programs.html#rescue` until its own page is approved.
- The shared-header **Support the Mission** link goes to `support.html`. The direct PayPal link remains used by approved on-page support actions.
- Required Privacy Policy and Legal Disclosures links and official social-media links remain available; they are not program-navigation links.

## RRM icon system

Icons on the Rebel Ranch Ministries public site use one consistent visual family unless an approved program-specific standard explicitly overrides it.

- Every icon sits inside a dark-green circular disk using `#173A26`.
- The circle uses a thin `2px` border in `#4A7C59`.
- Icon artwork uses gold `#EF9F27` and green `#97C459` linework.
- Do not mix white, burgundy, tan, brown, multicolor, or bare glyph icons into the same RRM page icon family.
- Do not place some icons in circles while leaving neighboring icons without circles.
- The circular disk is an icon container, not a button or pill. Interaction belongs to the clearly clickable row, card, or control containing it.
- Keep stroke weight, visual weight, internal spacing, and displayed size consistent within each section.
- Icons with different meanings must use different symbols. In particular, **Rebel Ranch Academy**, **Educators**, and **Knowledge** must not repeat the same education symbol.
- Check every icon against the actual surface behind it. Dark-green artwork must not disappear against the forest-green page.
- When an expandable source strengthens a specific outcome, place the corresponding outcome icon and label inside that expansion so visitors do not have to compare disconnected icon groups.

The approved symbol assignments and filenames are listed in [`rrm-icon-inventory.md`](rrm-icon-inventory.md).

## Locked spacing

- Content width: `min(1160px, 92vw)`.
- Major section padding: `clamp(4.5rem, 8vw, 7rem)`.
- Every major content section after the hero uses this same padding above and below. Do not add separate section margins, extra internal vertical padding, or one-off spacing overrides.
- Every major section handoff after the hero uses the approved full-width green divider with its centered gold accent.
- Section-heading-to-content spacing: `clamp(2rem, 4vw, 3.25rem)`.
- **Balanced columns (owner, DEC-057):** on computers, side-by-side columns are about the same height. A small picture with a lot of words is stacked instead: centered title, picture, then the words in two columns (`rrm-media--stacked`).
- Card grid gap: `18px`; two-column gap: `20px`; card padding: `24px`.

## Locked public typography

- RRM organization pages use `Arial, Helvetica, sans-serif` with a `16px` base and `1.65` body line height.
- Primary page headings use `clamp(3rem, 8vw, 6.4rem)` with `1.08` line height.
- Major section headings use `clamp(2.15rem, 5vw, 4rem)` with `1.08` line height.
- Card and subsection headings use `clamp(1.15rem, 2vw, 1.45rem)` with `1.15` line height.
- Standard paragraphs, lists, labels, and form controls remain at least `1rem` (`16px`). Fine print may use `.8rem` (`12.8px`) with `1.5` line height.
- These shared measurements apply to RRM organization pages through the `rrm-site-standard` layer in `assets/css/public-surface.css`.
- Separate program brands and internal operations tools keep their own approved typography and layout systems unless the owner explicitly authorizes a change to that program or tool.

## Shared shell

- Every live RRM public page uses `assets/css/public-surface.css` and `assets/js/public-shell.js` for the shared header/footer shell.
- The official RRM logo must be linked from `assets/`; never embed the logo or any other image as base64 data in HTML or CSS.
- The Programs dropdown may include direct links to Business Freedom, Creation Station, Rebel Ranch Academy, Marketplace, Roots, Boots & Animal Poops, Rebel Ranch Rescue, and Partner With Us. `programs.html` must also be accessible as the all-programs destination.

## Do not use on approved RRM public surfaces

- The former `#1A3620` page background.
- The former `#274D2C` to `#1D3D24` card fade.
- The former radial page background or near-black card surface.
- A bounded or rounded hero-gradient container.
- White or cream page surfaces.
- Large multicolor divider bars, thick featured-card borders, brown-and-gold card surfaces, decorative copy boxes, or nested boxes.
- Non-clickable pill-shaped labels or badges.
- Any approved-surface change that alters Creation Station or expands into unapproved repository pages.
