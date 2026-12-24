# Rebel Ranch Academy — Type and Header Standard (v1)

**Owner decision:** 2026-12-23 (Brooklyn Ritchie). The owner approved the font fixes, asked for one font standard across all Academy pages, and approved the header redesign and the hero buttons.
**Applies to:** every public Academy web page: `rebel-ranch-academy.html`, `academy-learning-interest.html`, and any new page that uses `assets/academy/homepage/homepage.css`.
**Where it lives in code:** the final block of `assets/academy/homepage/homepage.css`, marked `REBEL RANCH ACADEMY — TYPE & HEADER STANDARD v1`. All sizes come from the `--rra-*` variables at the top of that block.

## 1. Why this exists

On the live page the owner couldn't read some of the text:
- the header links were 12px;
- the hero line was a light (thin) weight;
- card buttons were 15px;
- footer text was 11–12px.

Across the older stylesheet, sizes had been set again and again, layer on layer, so no two pages matched. This standard fixes one set of sizes for every Academy page.

## 2. Type sizes

| Use | Variable | Size |
|---|---|---|
| Smallest text allowed anywhere (card text, card buttons, footer, fine print) | `--rra-text-min` | **16px** |
| Paragraphs | `--rra-text-body` | 18px |
| Small labels above headings (eyebrows) | `--rra-text-eyebrow` | 20px, letter spacing 0.12em |
| Lead line under a headline | `--rra-text-lead` | 22–30px (scales with the screen), weight 500 |
| Main buttons | `--rra-text-button` | 18px |
| Header menu links | `--rra-text-nav` | 18px. The condensed font reads small, so 16px is not enough here. |
| "REBEL RANCH ACADEMY" beside the logo | `--rra-brand-name` | 26px computer · 22px tablet/phone · 17px at 380px and narrower |

Rules:
1. **Nothing on an Academy page is smaller than 16px.** The check measures every piece of visible text at every test width and must report 0 under 16px.
2. **No light (thin) weights for lead lines on dark backgrounds.** Use 500 or heavier.
3. **Change sizes only through the variables.** Don't add font sizes to a single page. If a size truly has to change, change the variable and record it here with the owner's approval.
4. Fonts stay as they are: Barlow Condensed for headings, labels, buttons and the brand name; Barlow for body text; Permanent Marker only where the brand already uses it ("Responsible Rebels", "Life expects.").

## 3. Header

**Computer (1100px and wider):**
- **Left:** the approved Academy logo, then "REBEL RANCH ACADEMY" on **one line**. "REBEL RANCH" is cream; "ACADEMY" is amber. Logo and name are centered together.
- **Right:** ← Rebel Ranch Ministries · Home · Curriculum · Get Involved, then a **normal-size Contact Us button at the far right**.

**Tablet, small laptop and phone (narrower than 1100px):** logo and name on the left; **Menu** button on the right. The menu opens below the header. The full header needs about 1,065px on one line (including a scrollbar), so the Menu button is used below 1100px. Menu links never break onto two lines.

**Logo:**
- File: `assets/rebel_ranch_academy_logo_transparent-cropped.png`. This is the approved RRA mark (listed in `docs/brand-guide.md`), cropped to its edges.
- Size: 64px on computers, 48px on tablet/phone, 42px or smaller at 380px. The mark has thin gold lines that disappear when it is smaller.
- Never redraw, recolor or replace it. `VERIFICATION-AND-BRAND-CONTROL.md` applies.
- It is decorative next to the written name, so its `alt` is empty.

## 4. Hero buttons and "Are You a Rebel?"

The hero's two buttons match the page's two paths, and each names where it goes:

| Button | Goes to |
|---|---|
| **Hands-On Learning →** | `#hands-on` (the Hands-On Learning section) |
| **One-on-One Skills →** | `#curriculum` (the Practical Life Skills section) |

Word choice (owner-approved 2026-12-23):
- **"Learning"** is used for hands-on group experiences (warm; fits homeschool families).
- **"Skills"** is used for one-on-one practical life skills (concrete; fits teens and adults).
- **Don't use "education"** in Academy marketing. It sounds like a school (grades, accreditation, transcripts), and the Academy is positioned as a learning resource, not a school.
- This does not change compliance wording required on PEP/Step Up paperwork.

"Are You a Rebel?" opens the "Join the Rebellion" sign-up box: general Rebel Ranch Ministries updates. It is not an Academy path, so it **does not go in the hero**. It sits in the closer at the bottom of the page, next to "Explore Learning Areas".

## 5. Site-wide rules that also apply to Academy pages

The Academy keeps its own maroon and gold brand, but the site-wide carousel, mobile card, responsive and motion/transition rules in `docs/rrm-visual-rules.md` apply here too. On phones, two or more cards side by side use the shared carousel. The Academy sets only the four `--carousel-btn-*` colors: #490609 background, #f7ecd6 arrow, #ffd15a border, #1195c0 focus ring.

## 6. Checks before any Academy page change is called done

- Test widths: 320, 360, 390, 430, 600, 768, 850, 851, every 10px from 880 to 1290, then 1366, 1440, 1600 and 1920.
- At every test width:
  - no sideways scrolling;
  - **0 visible text under 16px**;
  - logo and brand name on one line and centered together;
  - the menu does not overlap the brand.
- Below 1100px the Menu button opens the menu.
- Test with a scrollbar showing as well (a real browser window), not only without one: the scrollbar takes about 15px of width. A 2026-12-23 header shipped with links wrapping at 1024–1065px because the tests ran without a scrollbar.
- No script errors.
- Owner sees screenshots at 1440, 1024 and 390 before merge. The builder can't approve their own visual work (`AGENTS.md`).
