// The baseline may only go down. Usage: node ratchet.mjs <baseline.json from main>
import fs from 'node:fs';
import path from 'node:path';
import { HERE, loadLimits, readJson } from './lib.mjs';

const before = readJson(process.argv[2], null);
if (!before || !Object.keys(before).length) { console.log('No earlier baseline to compare with.'); process.exit(0); }
const now = readJson(path.join(HERE, 'baseline.json'), {});
loadLimits(); // stops if an exception has no owner decision number
const exceptions = readJson(path.join(HERE, 'exceptions.json'), []);
const raised = [];
for (const [page, rules] of Object.entries(now)) {
  if (!before[page]) { raised.push(`${page}: new page, it must start with no problems`); continue; }
  for (const [rule, n] of Object.entries(rules)) {
    const was = before[page][rule] ?? 0;
    if (n > was && !exceptions.some((e) => e.page === page && e.rule === rule)) raised.push(`${page} ${rule}: ${was} -> ${n}`);
  }
}
raised.forEach((r) => console.log(`FAIL baseline raised: ${r}`));
if (raised.length) console.log('Fix the page, or ask the owner for a decision and add it to exceptions.json.');
process.exit(raised.length ? 1 : 0);
