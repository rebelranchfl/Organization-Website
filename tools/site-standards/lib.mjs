// Shared helpers for the website checks. Rules and limits: docs/web-standards.md
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '../..');
export const LIVE = 'https://rebelranchministries.org/';
export const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback);
export const pages = readJson(path.join(HERE, 'pages.json'));

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.woff2': 'font/woff2',
};

// Serves the site from the checked-out files, compressed the way GitHub Pages does it.
export function serve() {
  const server = http.createServer((req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { pathname = '/'; }
    let file = path.join(ROOT, pathname);
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    if (pathname.endsWith('/')) file = path.join(file, 'index.html');
    fs.readFile(file, (error, body) => {
      if (error) { res.writeHead(404).end('Not found'); return; }
      const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const headers = { 'content-type': type, 'cache-control': 'max-age=600' };
      if (/text|javascript|json|svg/.test(type)) { body = zlib.gzipSync(body); headers['content-encoding'] = 'gzip'; }
      headers['content-length'] = body.length;
      res.writeHead(200, headers).end(body);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() });
  }));
}

export const pageUrl = (base, page) => base + (page === 'index' ? '' : `${page}.html`);

export const RULES = readJson(path.join(HERE, 'rules.json'));

// exceptions.json: [{ "page": "contact", "rule": "S4", "limit": 3, "decision": "DEC-040" }]
export function loadLimits(baselineFile = path.join(HERE, 'baseline.json')) {
  const baseline = readJson(baselineFile, {});
  const exceptions = readJson(path.join(HERE, 'exceptions.json'), []);
  for (const e of exceptions) {
    if (!/^DEC-\d+$/.test(e.decision || '')) throw new Error(`exceptions.json: ${e.page} ${e.rule} needs an owner decision number (DEC-###)`);
  }
  return (page, rule) => {
    const exception = exceptions.find((e) => e.page === page && e.rule === rule);
    return exception ? exception.limit : (baseline[page]?.[rule] ?? 0);
  };
}
