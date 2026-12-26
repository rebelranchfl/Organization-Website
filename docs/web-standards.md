# Website Standards

**Status:** Draft (2026-12-26). The owner left the technical rules to the builder; owner decisions are the rows marked DEC. It becomes the controlling list when its pull request is merged.
**Applies to:** every page a visitor can open on rebelranchministries.org, in every program.
**Read this first** before changing any public page. Program documents still decide colors, fonts, logos and wording.

Each rule has a number, a limit you can measure, and how it is checked. **Auto** means a check runs by itself on every pull request and every week on the live site. **By eye** means a person must look, because software can't judge it.

## 1. The rules

### Accessibility (W3C WCAG 2.2, Level AA)

| Rule | Limit | Source | Checked |
|---|---|---|---|
| A1 | No problems found by axe-core: contrast 4.5:1 for text and 3:1 for large text, text alternatives, labels, correct markup, tap targets 24px | WCAG 1.1.1, 1.3.1, 1.4.3, 2.5.3, 2.5.8, 4.1.2 | Auto |
| A2 | No sideways scrolling at any width from 320 to 1920px | WCAG 1.4.10 | Auto |
| A3 | Name, email and phone boxes set `autocomplete` | WCAG 1.3.5 | Auto |
| A4 | Text on a photo or color fade also meets 4.5:1 (large text 3:1) at its hardest spot | WCAG 1.4.3 | By eye, with a contrast tool: axe-core can't measure these |
| A5 | No text cut off, at 200% text size or with wider letter spacing | WCAG 1.4.4, 1.4.12 | By eye |
| A6 | Everything works with the keyboard alone, and the selected item is always visible | WCAG 2.1.1, 2.4.7, 2.4.11 | By eye |
| A7 | Anything that moves by itself stops within 5 seconds or has a pause button, and stays still for visitors who turn motion off | WCAG 2.2.2, 2.3.3 | By eye |
| A8 | Form box edges have 3:1 contrast, required boxes are marked, and errors say what to fix beside the box | WCAG 1.4.11, 3.3.1, 3.3.2; USWDS forms | By eye |

### Layout and type (USWDS and owner rules)

| Rule | Limit | Source | Checked |
|---|---|---|---|
| L1 | No text smaller than 14px, including fine print, header and footer | Owner, handoff document 66 | Auto |
| L2 | Body text at least 16px. Short all-capital labels follow L1 | USWDS typography | Auto |
| L3 | Tap targets at least 44 by 44px on phones | Owner, `rrm-visual-rules.md` | Auto |
| L4 | Pill shapes only on things you can click | Owner, `AGENTS.md` section 10 | Auto |
| L5 | Lines of 45 to 90 characters, about 66 for long text, line height about 1.5 | USWDS typography | By eye |
| L7 | Design for the phone first; the layout adjusts by itself to every screen from 320 to 1920px. Large screens may show more detail | Owner, DEC-041 | By eye, plus A2 |
| L8 | Do not overwhelm: one main next step per section, and no long rows of equal choices | Owner, DEC-041; NN/g heuristic 8 | By eye |
| L9 | One left edge and one right edge for every section on a page. Text lines up on the left edge, and grids and pictures reach the right edge | Owner, DEC-050 | By eye |
| L11 | Section titles are centered. On computers, a title that belongs to one column of a two-column section stays over that column's words. On phones every main title is centered. Paragraphs and lists stay left so they are easy to read | Owner, DEC-053 | By eye |
| L12 | You can always see where one section ends and the next begins. On light program pages, neighboring sections switch between light and dark green, and each opens with the line and centered gold accent. On forest-green RRM pages, the standard divider line does this job. One topic, one section | Owner, DEC-055; `rrm-visual-rules.md` | Auto |
| L13 | On RRM's own pages a title is one color. Gold is for key lines in the text. Creation Station, Business Freedom, the Academy and RRM Local keep their own title styles | Owner, DEC-055, DEC-056 | Auto, RRM pages |
| L14 | On phones, a section with a picture always goes title, picture, words, button, including the top of the page | Owner, DEC-056 | By eye; shared `rrm-media` class |
| L10 | No big empty gap: when two columns sit side by side, both are filled to about the same height. Centering the short side doesn't fix it, it only splits the gap above and below. Use a picture shaped like the space (wide next to a few lines, tall next to a long list). When a small picture goes with a lot of words, stack them: title, picture, then the words in two columns. With nothing to put in the second column, use one column | Owner, DEC-050, DEC-057 | Auto (over 240px empty, above and below together); shared `rrm-media--stacked` class |
| L6 | On phones, two or more cards in a group use the shared carousel | Owner, `rrm-visual-rules.md` | By eye |

### Search (Google Search Essentials)

| Rule | Limit | Checked |
|---|---|---|
| S1 | Exactly one main heading (H1) shown, and it names the page | Auto (count) |
| S2 | A title and a search description | Auto |
| S3 | Every public page is in `sitemap.xml` and not blocked from search | Auto |

### Speed

| Rule | Limit | Source | Checked |
|---|---|---|---|
| V1 | Main content shows within 2.5 seconds on a phone (LCP) | Core Web Vitals | Auto |
| V2 | Layout shift 0.1 or less (CLS) | Core Web Vitals | Auto |
| V3 | Reacts within 200 milliseconds (INP) | Core Web Vitals | Needs real visitor data; not measurable in a test |
| W1 | Page weight at most 1,500 KB | Owner, handoff document 66 | Auto |
| W2 | No picture over 250 KB | Owner, handoff document 66 | Auto |
| W3 | No logo over 30 KB | Owner, handoff document 66 | Auto |

### Names, money and offerings (owner decisions)

| Rule | Limit | Source | Checked |
|---|---|---|---|
| N1 | "RRM Local", never "Rebel Ranch Local". Never "Rebel Ranch" alone. Academy, Rescue and "Rebel Ranch Marketplace" as the legal name are allowed | DEC-037 | Auto |
| N2 | The church is "Faith Family & Nature Church, Inc." (no comma after Faith) | Owner, 2026-12-23 | Auto |
| N3 | No picnic or gift certificate wording on public pages | Owner, 2026-12-26 | Auto |
| N4 | Taglines never mix: RRM "Faith, Family & Freedom"; the church "Faith, Family & Nature" | DEC-021 | By eye |
| M1 | Anywhere money is collected, the page says beside the button that it goes to the church | DEC-021 | By eye |
| O1 | Every price and booking link sits inside a `data-offer` switch | Owner, 2026-12-24 | Auto on pages that sell visits, classes and labs |
| E1 | No script errors and no missing files | `site-design-system.md` | Auto |

## 2. How the checks work

- `tools/site-standards/pages.json` lists every page as public, utility or excluded. A new page that is not listed fails.
- `tools/site-standards/baseline.json` holds the number of problems each page had on 2026-12-26. **A pull request fails when any number goes up.** This lets work continue while the old problems are being fixed. The goal for every number is zero.
- A problem fails a pull request only when a second look finds it too, because loading order can change what one visit downloads.
- After fixing a page, run `node check.mjs --update` (and `node speed.mjs --update`). It only lowers numbers. A raised number fails on its own.
- Breaking a rule on purpose needs an owner decision (a DEC-### row in `rrm_operations.compliance_decisions`), listed in `tools/site-standards/exceptions.json` as `{ "page", "rule", "limit", "decision" }`. Never edit the baseline up.
- Pull requests are checked without the database, so the same files always give the same answer. The weekly run checks the live site with the database, so it also sees wording, prices and photos changed in the back office.

Run it: `cd tools/site-standards && npm ci && npx playwright install chromium && node check.mjs`

## 3. What the checks can't do

They don't judge whether a page is clear, honest, persuasive or on brand, and they don't replace the owner's approval of a preview. Passing them is the floor. The visual review in `docs/site-design-system.md` section 10 and the evidence gate in `docs/verification-gates.md` still apply.

## 4. Adding a rule

When the owner decides something no standard covers, give it the next number here with its DEC-### source. If it can be measured, add it to `tools/site-standards/check.mjs` in the same pull request.
