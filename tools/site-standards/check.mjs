// Checks every public page against docs/web-standards.md.
//   node check.mjs                 compare the files in this folder with baseline.json (used on pull requests)
//   node check.mjs --live          the same checks on the live website (used weekly)
//   node check.mjs --update        lower the baseline after fixes; it never raises a number
//   node check.mjs --only=a,b      just these pages
// A page passes when no rule is worse than its baseline. The baseline holds the problems found on 2026-12-26
// and may only go down. Raising a number needs an owner decision in exceptions.json.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { HERE, ROOT, LIVE, RULES, loadLimits, pageUrl, pages, readJson, serve } from './lib.mjs';

const args = process.argv.slice(2);
const live = args.includes('--live');
const update = args.includes('--update');
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const baselineFile = path.join(HERE, 'baseline.json');
const list = [...pages.public, ...pages.utility].filter((p) => !only || only.includes(p));
const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
const WIDTHS = [320, 360, 390, 768, 1024, 1280, 1366, 1920];

// Runs inside the page.
function measure(phone) {
  const shown = (e) => {
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && Number(s.opacity) > 0.05 && e.checkVisibility();
  };
  const name = (e) => e.tagName.toLowerCase() + (e.id ? `#${e.id}` : e.classList.length ? `.${[...e.classList].slice(0, 2).join('.')}` : '');
  const words = (e) => (e.innerText || e.getAttribute('aria-label') || e.name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const small = new Set(); const body = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.trim(); const e = node.parentElement;
    if (text.length < 2 || !e || /^(SCRIPT|STYLE|NOSCRIPT|OPTION|TEMPLATE)$/.test(e.tagName) || !shown(e)) continue;
    const size = parseFloat(getComputedStyle(e).fontSize);
    if (size < 13.99) small.add(`${name(e)} ${size.toFixed(1)}px "${text.slice(0, 30)}"`.replace(/"[^"]*"$/, ''));
    else if (size < 15.99 && text.length > 30 && e.closest('main p, main li, main dd') && getComputedStyle(e).textTransform !== 'uppercase') body.add(`${name(e)} ${size.toFixed(1)}px`);
  }
  const out = { small: [...small], body: [...body], taps: [], pills: [], offers: [] };
  if (phone) {
    for (const e of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button]')) {
      if (!shown(e) || e.type === 'file') continue;
      const label = /^(checkbox|radio)$/.test(e.type) ? e.closest('label') : null;
      const r = (label || e).getBoundingClientRect();
      if (r.right < 0 || r.width <= 2) continue;
      const around = e.closest('p, li, label, dd, span');
      const inSentence = getComputedStyle(e).display === 'inline' && around && around.innerText.trim().length > (e.innerText || '').trim().length + 8;
      if (!inSentence && (r.width < 43.5 || r.height < 43.5)) out.taps.push(`${name(e)} "${words(e)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }
  for (const e of document.querySelectorAll('body *')) {
    if (!shown(e) || !e.innerText?.trim()) continue;
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    if (r.height < 14 || r.height > 70 || r.width < r.height * 1.35 || r.width > 500) continue;
    const radius = parseFloat(s.borderTopLeftRadius) * (s.borderTopLeftRadius.includes('%') ? r.height / 100 : 1);
    const drawn = s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none' || (parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none');
    if (radius < r.height / 2 - 1 || !drawn) continue;
    if (e.closest('a, button, label, summary, input, select, textarea, [role=button], [role=tab]') || e.querySelector('a, button, input')) continue;
    out.pills.push(`${name(e)} "${words(e)}"`);
  }
  // offer-visibility.js hides booking links, and the cards that sell them, by itself while that booking type is off.
  const bookingSwitch = !!document.querySelector('script[src*="offer-visibility.js"]');
  for (const e of document.querySelectorAll('main *, dialog *')) {
    if (bookingSwitch && (e.matches('a[href*="book.html?type="]') || e.closest('.ss-offer'))) continue;
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join('');
    if ((/\$\d/.test(own) || e.matches('a[href*="book.html?type="]')) && !e.closest('[data-offer], script, style')) out.offers.push(`${name(e)} "${own.trim().slice(0, 40)}"`);
  }
  // Two columns side by side where one stops far above the other leave a big empty space (L10).
  out.gaps = [];
  if (!phone) {
    const filled = (e) => { const s = getComputedStyle(e); return s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none' || parseFloat(s.borderTopWidth) > 0; };
    const extent = (e) => {
      if (filled(e) || /^(IMG|PICTURE|VIDEO|SVG|INPUT|SELECT|TEXTAREA|BUTTON|IFRAME)$/i.test(e.tagName)) { const r = e.getBoundingClientRect(); return [r.top, r.bottom]; }
      let top = Infinity; let bottom = -Infinity;
      for (const node of e.childNodes) {
        let part = null;
        if (node.nodeType === 3 && node.nodeValue.trim()) { const range = document.createRange(); range.selectNodeContents(node); const r = range.getBoundingClientRect(); part = [r.top, r.bottom]; }
        else if (node.nodeType === 1 && shown(node)) part = extent(node);
        if (part) { top = Math.min(top, part[0]); bottom = Math.max(bottom, part[1]); }
      }
      return [top, bottom];
    };
    for (const box of document.querySelectorAll('main *')) {
      const s = getComputedStyle(box);
      if (!/^(grid|flex)$/.test(s.display) || !shown(box) || box.getBoundingClientRect().width < 700) continue;
      const centered = s.alignItems === 'center';
      // A banner with only its buttons centered beside the words is a normal layout, not an empty column.
      const onlyButtons = (e) => { const c = e.cloneNode(true); c.querySelectorAll('a, button').forEach((x) => x.remove()); return !!e.querySelector('a, button') && !c.textContent.trim() && !c.querySelector('img, picture, video, svg'); };
      if (centered && [...box.children].some((c) => shown(c) && onlyButtons(c))) continue;
      const columns = new Map();
      for (const child of box.children) {
        if (!shown(child) || /^(absolute|fixed)$/.test(getComputedStyle(child).position)) continue;
        if (child.getBoundingClientRect().width > box.getBoundingClientRect().width * 0.7) continue; // a full-width row
        const left = Math.round(child.getBoundingClientRect().left / 8);
        const [top, bottom] = extent(child);
        const was = columns.get(left) || [Infinity, -Infinity];
        columns.set(left, [Math.min(was[0], top), Math.max(was[1], bottom)]);
      }
      if (columns.size !== 2) continue;
      const [a, b] = [...columns.values()];
      // The two must really sit side by side, and each must hold something.
      if (![a, b].every((c) => Number.isFinite(c[0])) || a[1] < b[0] || b[1] < a[0]) continue;
      const [short, tall] = a[1] - a[0] < b[1] - b[0] ? [a, b] : [b, a];
      // A centered short side splits the same empty space above and below, so count both halves.
      const below = Math.max(0, tall[1] - short[1]); const above = Math.max(0, short[0] - tall[0]);
      const empty = centered ? above + below : Math.max(below, above);
      if (empty > 240 && short[1] - short[0] < (tall[1] - tall[0]) * 0.6) out.gaps.push(`${name(box)} ${Math.round(empty)}px empty`);
    }
  }
  // Neighboring sections must not blend together: a clear change of background, or the standard divider line (L12).
  out.blends = [];
  const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const solid = (e) => { // the section's own color, or the one showing through from behind it
    for (let n = e; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (/url\(/.test(s.backgroundImage)) return null; // a picture never blends in
      const c = rgb(s.backgroundImage.match(/rgba?\([^)]+\)/)?.[0] || s.backgroundColor);
      if (c.length === 3 || c[3] > 0.5) return c.slice(0, 3);
    }
    return [255, 255, 255];
  };
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const lined = (e) => parseFloat(getComputedStyle(e).borderTopWidth) >= 1 || ['::before', '::after'].some((p) => {
    const s = getComputedStyle(e, p);
    return s.content !== 'none' && s.display !== 'none' && s.position === 'absolute' && parseFloat(s.top) <= 1 && parseFloat(s.height) <= 6 && parseFloat(s.width) >= e.clientWidth * 0.9;
  });
  const sections = [...document.querySelectorAll('main > section')].filter((e) => shown(e) && e.offsetHeight > 60);
  sections.slice(1).forEach((e, i) => {
    const [a, b] = [solid(sections[i]), solid(e)];
    if (!a || !b || lined(e)) return;
    const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
    if ((x + 0.05) / (y + 0.05) < 3) out.blends.push(`${name(e)} looks like the section above it`);
  });
  // A title is one color (L13).
  out.twoTone = [...document.querySelectorAll('main h1, main h2')].filter((e) => shown(e) && [...e.querySelectorAll('*')].some((c) => c.innerText?.trim() && getComputedStyle(c).color !== getComputedStyle(e).color)).map((e) => `"${words(e)}"`);
  out.h1 = [...document.querySelectorAll('h1')].filter(shown).length;
  out.text = document.body.innerText;
  out.title = document.title.trim();
  out.description = document.querySelector('meta[name=description]')?.content.trim() || '';
  out.noindex = /noindex/i.test(document.querySelector('meta[name=robots]')?.content || '');
  out.autofill = [...document.querySelectorAll('form input')].filter((e) => /^(name|email|phone)$/.test(e.name) && !e.autocomplete).map((e) => e.name);
  return out;
}

// Programs with their own title styles (owner, DEC-056); L13 is for RRM's own pages.
const OWN_STYLE = /^(creation|business|academy|rebel-ranch-academy|marketplace)/;
const OFFER_PAGES = new Set(['experiences', 'roots-boots-animal-poops', 'small-space-growing', 'rebel-ranch-academy', 'index', 'programs']);

async function checkPage(browser, base, page) {
  const found = Object.fromEntries(Object.keys(RULES).filter((r) => !r.startsWith('V')).map((r) => [r, new Set()]));
  const context = await browser.newContext({ serviceWorkers: 'block' });
  if (!live) {
    // The files are checked on their own: no database and no outside scripts, so the same files always give the same answer.
    await context.route((u) => !u.href.startsWith(base) && !/^fonts\.(googleapis|gstatic)\.com$/.test(u.host), (r) => r.abort());
  }
  let weight = 0;
  const html = await (await context.request.get(pageUrl(base, page))).text();
  for (const width of [390, 1366]) {
    const tab = await context.newPage();
    await tab.setViewportSize({ width, height: width === 390 ? 844 : 768 });
    let bytes = 0;
    tab.on('pageerror', (e) => found.E1.add(String(e.message).slice(0, 120)));
    tab.on('response', async (r) => {
      if (!r.url().startsWith(base)) return;
      const file = decodeURIComponent(r.url().slice(base.length));
      if (r.status() >= 400) { found.E1.add(`${r.status()} ${file}`); return; }
      const size = Number(r.headers()['content-length'] || 0);
      bytes += size;
      if (r.request().resourceType() !== 'image') return;
      if (size > 250 * 1024) found.W2.add(`${file} ${Math.round(size / 1024)} KB`);
      if (/logo/i.test(file) && size > 30 * 1024) found.W3.add(`${file} ${Math.round(size / 1024)} KB`);
    });
    await tab.goto(pageUrl(base, page), { waitUntil: 'load', timeout: 45000 });
    await tab.waitForTimeout(live ? 2500 : 800);
    const height = await tab.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < height; y += 600) { await tab.evaluate((top) => scrollTo(0, top), y); await tab.waitForTimeout(40); }
    await tab.waitForTimeout(500);
    await tab.evaluate(() => scrollTo(0, 0));
    const m = await tab.evaluate(measure, width === 390);
    m.small.forEach((x) => found.L1.add(x.trim()));
    m.body.forEach((x) => found.L2.add(x));
    m.taps.forEach((x, i) => found.L3.add(`${i}: ${x}`));
    m.pills.forEach((x) => found.L4.add(x));
    m.blends.forEach((x) => found.L12.add(x));
    if (!OWN_STYLE.test(page)) m.twoTone.forEach((x) => found.L13.add(x));
    m.gaps.forEach((x, i) => found.L10.add(`${i}: ${x}`));
    weight = Math.max(weight, bytes);
    await tab.evaluate(axeSource);
    const problems = await tab.evaluate(async () => {
      const r = await axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        rules: { 'target-size': { enabled: true } },
      });
      return r.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`));
    });
    problems.forEach((x) => found.A1.add(x));
    if (width === 390) {
      if (m.h1 !== 1) found.S1.add(`${m.h1} shown`);
      if (!m.title) found.S2.add('no title');
      if (!m.description) found.S2.add('no description');
      if (pages.public.includes(page)) {
        if (m.noindex) found.S3.add('blocked from search (noindex)');
        if (page !== 'index' && !sitemap.includes(`/${page}.html<`)) found.S3.add('not in sitemap.xml');
      }
      m.autofill.forEach((x, i) => found.A3.add(`${i}: ${x}`));
      if (OFFER_PAGES.has(page)) m.offers.forEach((x, i) => found.O1.add(`${i}: ${x}`));
      [...m.text.matchAll(/Rebel Ranch Local|Rebel Ranch(?!\s+(Ministries|Academy|Rescue|Marketplace|Local))/gi)].forEach((x, i) => found.N1.add(`${i}: ${m.text.slice(Math.max(0, x.index - 15), x.index + 35).replace(/\s+/g, ' ')}`));
      [...m.text.matchAll(/Faith, Family (&|and) Nature Church/g)].forEach((x, i) => found.N2.add(`${i}: ${x[0]}`));
      const source = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ');
      [...source.matchAll(/picnic|gift certificate/gi)].forEach((x, i) => found.N3.add(`${i}: ${source.slice(Math.max(0, x.index - 20), x.index + 30).replace(/\s+/g, ' ')}`));
    } else {
      for (const w of WIDTHS) {
        await tab.setViewportSize({ width: w, height: 800 });
        await tab.waitForTimeout(150);
        const over = await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 0) found.A2.add(`${w}px wide: ${over}px too wide`);
      }
    }
    await tab.close();
  }
  await context.close();
  const over = Math.max(0, Math.round(weight / 1024) - 1500);
  const counts = Object.fromEntries(Object.entries(found).map(([rule, set]) => [rule, set.size]));
  counts.W1 = over;
  if (over) found.W1.add(`${Math.round(weight / 1024)} KB`);
  return { counts, found };
}

let limit = loadLimits();
// Page weight can wobble by a few KB between runs.
const isWorse = (page, rule, n) => n > limit(page, rule) + (rule === 'W1' ? 25 : 0);
const problems = [];
const listed = new Set([...pages.public, ...pages.utility, ...pages.excluded]);
for (const file of fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'))) {
  if (!listed.has(file.slice(0, -5))) problems.push({ page: file.slice(0, -5), rule: 'list', text: 'New page: add it to tools/site-standards/pages.json' });
}

const server = live ? { url: LIVE, close() {} } : await serve();
const browser = await chromium.launch();
const results = {};
const queue = [...list];
await Promise.all(Array.from({ length: live ? 2 : 3 }, async () => {
  for (let page = queue.shift(); page; page = queue.shift()) {
    try {
      const first = results[page] = await checkPage(browser, server.url, page);
      if (update || !Object.entries(first.counts).some(([rule, n]) => isWorse(page, rule, n))) continue;
      // Loading order can change what one visit downloads, so a problem counts only when a second look finds it too.
      const second = await checkPage(browser, server.url, page);
      for (const rule of Object.keys(first.counts)) {
        if (second.counts[rule] < first.counts[rule]) { first.counts[rule] = second.counts[rule]; first.found[rule] = second.found[rule]; }
      }
    } catch (error) {
      problems.push({ page, rule: 'open', text: `Could not check this page: ${String(error.message).split('\n')[0]}` });
    }
  }
}));
await browser.close();
server.close();

if (update) {
  const old = readJson(baselineFile, null);
  const next = old || {};
  for (const [page, { counts }] of Object.entries(results)) {
    const known = page in next; // on a known page a missing number means 0
    next[page] ??= {};
    for (const [rule, n] of Object.entries(counts)) {
      const value = known ? Math.min(next[page][rule] ?? 0, n) : n;
      if (value) next[page][rule] = value; else delete next[page][rule];
    }
  }
  fs.writeFileSync(baselineFile, `${JSON.stringify(next, Object.keys(RULES).concat(Object.keys(next)).sort(), 1)}\n`);
  console.log('baseline.json updated');
  limit = loadLimits();
}

let open = 0;
for (const page of list) {
  if (!results[page]) continue;
  for (const [rule, n] of Object.entries(results[page].counts)) {
    open += rule === 'W1' ? 0 : n;
    if (isWorse(page, rule, n)) {
      problems.push({ page, rule, text: `${RULES[rule]}: ${n}, was ${limit(page, rule)}`, examples: [...results[page].found[rule]].slice(0, 8) });
    }
  }
}
fs.writeFileSync(path.join(HERE, 'results.json'), JSON.stringify({ live, problems, counts: Object.fromEntries(Object.entries(results).map(([p, r]) => [p, r.counts])) }, null, 1));
for (const p of problems) {
  console.log(`FAIL ${p.page}.html  [${p.rule}] ${p.text}`);
  p.examples?.forEach((x) => console.log(`       ${x}`));
}
console.log(problems.length ? `\n${problems.length} new problem(s). Rules: docs/web-standards.md` : `\nNo page got worse. ${open} known problem(s) from the 2026-12-26 audit are still open.`);
process.exit(problems.length ? 1 : 0);
