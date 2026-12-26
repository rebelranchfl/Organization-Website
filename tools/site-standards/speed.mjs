// Mobile Lighthouse on every public page: main content time (LCP) and layout shift (CLS).
//   node speed.mjs            compare with baseline.json      --update  lower the baseline      --live  the live website
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import lighthouse from 'lighthouse';
import { launch } from 'chrome-launcher';
import { HERE, LIVE, RULES, loadLimits, pageUrl, pages, readJson, serve } from './lib.mjs';

const args = process.argv.slice(2);
const live = args.includes('--live');
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const list = pages.public.filter((p) => !only || only.includes(p));
const server = live ? { url: LIVE, close() {} } : await serve();
const chrome = await launch({ chromePath: chromium.executablePath(), chromeFlags: ['--headless', '--no-sandbox', '--disable-dev-shm-usage'] });
const run = async (page) => {
  const { lhr } = await lighthouse(pageUrl(server.url, page), {
    port: chrome.port, onlyAudits: ['largest-contentful-paint', 'cumulative-layout-shift'], logLevel: 'silent',
    ...(live ? {} : { blockedUrlPatterns: ['*supabase.co*', '*googletagmanager.com*', '*paypal.com*', '*onesignal.com*', '*workers.dev*'] }),
  });
  if (lhr.runtimeError?.code) throw new Error(lhr.runtimeError.message);
  return { V1: lhr.audits['largest-contentful-paint'].numericValue, V2: lhr.audits['cumulative-layout-shift'].numericValue * 1000 };
};
const over = (m) => ({ V1: Math.max(0, Math.round(m.V1 - 2500)), V2: Math.max(0, Math.round(m.V2 - 100)) });
const limit = loadLimits();
const worse = (page, o) => o.V1 > limit(page, 'V1') * 1.25 + 500 || o.V2 > limit(page, 'V2') + 30;
const counts = {}; const problems = [];
for (const page of list) {
  try {
    let runs = [await run(page)];
    // One slow run proves nothing: repeat twice and use the middle value.
    if (worse(page, over(runs[0]))) runs = [...runs, await run(page), await run(page)];
    const middle = (k) => runs.map((r) => r[k]).sort((a, b) => a - b)[runs.length >> 1];
    const m = { V1: middle('V1'), V2: middle('V2') };
    counts[page] = over(m);
    console.log(`${page}: LCP ${(m.V1 / 1000).toFixed(1)} s, CLS ${(m.V2 / 1000).toFixed(3)}`);
    if (!args.includes('--update') && worse(page, counts[page])) {
      for (const rule of ['V1', 'V2']) if (counts[page][rule] > limit(page, rule)) problems.push({ page, rule, text: `${RULES[rule]}: ${counts[page][rule]}, was ${limit(page, rule)}` });
    }
  } catch (error) { problems.push({ page, rule: 'open', text: `Could not measure: ${error.message.split('\n')[0]}` }); }
}
await chrome.kill();
server.close();
if (args.includes('--update')) {
  const file = path.join(HERE, 'baseline.json');
  const next = readJson(file, {});
  const measured = Object.values(next).some((p) => 'V1' in p || 'V2' in p); // after the first time a missing number means 0
  for (const [page, c] of Object.entries(counts)) {
    next[page] ??= {};
    for (const rule of ['V1', 'V2']) {
      const value = Math.min(next[page][rule] ?? (measured ? 0 : Infinity), c[rule]);
      if (value) next[page][rule] = value; else delete next[page][rule];
    }
  }
  fs.writeFileSync(file, `${JSON.stringify(next, Object.keys(RULES).concat(Object.keys(next)).sort(), 1)}\n`);
}
fs.writeFileSync(path.join(HERE, 'speed-results.json'), JSON.stringify({ live, problems, counts }, null, 1));
problems.forEach((p) => console.log(`FAIL ${p.page}.html  [${p.rule}] ${p.text}`));
process.exit(problems.length ? 1 : 0);
