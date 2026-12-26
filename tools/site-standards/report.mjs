// Sends the weekly results to public.ops_backlog (area "Website standards") through public.web_standards_report.
import path from 'node:path';
import fs from 'node:fs';
import { HERE, ROOT, readJson } from './lib.mjs';

const token = process.env.WEB_STANDARDS_TOKEN;
const files = ['results.json', 'speed-results.json'].map((f) => readJson(path.join(HERE, f), null));
if (files.some((f) => !f)) { console.log('A check did not finish, so nothing was sent.'); process.exit(1); }
const byPage = {};
for (const p of files.flatMap((f) => f.problems)) (byPage[p.page] ??= []).push([p.text, ...(p.examples || [])].join('\n  '));
const problems = Object.entries(byPage).map(([page, lines]) => ({ page, detail: lines.join('\n').slice(0, 4000) }));
if (!token) { console.log(`WEB_STANDARDS_TOKEN is not set, so nothing was sent. Pages with problems: ${problems.length}`); process.exit(0); }
const client = fs.readFileSync(path.join(ROOT, 'assets/js/supabase-client.js'), 'utf8');
const url = client.match(/SUPABASE_URL = "([^"]+)"/)[1];
const key = client.match(/SUPABASE_PUBLISHABLE_KEY = "([^"]+)"/)[1]; // public by design
const response = await fetch(`${url}/rest/v1/rpc/web_standards_report`, {
  method: 'POST',
  headers: { apikey: key, 'content-type': 'application/json' },
  body: JSON.stringify({ p_token: token, p_problems: problems }),
});
if (!response.ok) { console.log(`Not saved: ${response.status} ${await response.text()}`); process.exit(1); }
console.log(`Saved. Pages with problems: ${problems.length}`);
