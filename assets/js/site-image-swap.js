// Site image swap: lets the owner replace any picture on a public page from the back office (Site Photos tab).
// AI-Agent: Claude (claude-opus-5-6) · Session: Back office select all, normal days and extra time (2026-12-24)
// Owner decision 2026-12-24: every place with an image gets the same upload option the Pig Adventures area has.
// How it works: each picture has a key made from its page and file. If the owner uploaded a photo for that key,
// it is shown in place of the original. With no upload, or if anything fails, the original picture stays.
// Uploads are trimmed to the original's shape in the back office, so page layouts do not change.
// With two or more photos for one picture, a different one shows on each visit (no motion, so no pause button needed).
// Logos, icons and drawings are never swappable (docs/brand-guide.md: approved logos are not replaced).
const SUPABASE_URL = "https://dfrwxpuojeiykaignyny.supabase.co";
const PUBLISHABLE_KEY = "sb_publishable_Ts45JL34s7yFGW5hlI0pUA_-HRUt18a"; // public browser key, same as assets/js/supabase-client.js
const CACHE = "rrm-image-swap";

export const pageName = (path) => (path.split("/").pop() || "index").replace(/\.html$/, "") || "index";
export function filePath(url, base) {
  try { const u = new URL(url, base); return u.origin === new URL(base).origin ? decodeURIComponent(u.pathname) : null; } catch { return null; }
}
export const swappable = (path) => !!path && /\.(png|jpe?g|webp)$/i.test(path) && !/logo|emblem|icon|chevron|favicon|[-_ ]pin\.|\/merch\//i.test(path);
// Short, stable key: "img-" and a 53-bit hash of "page|file".
export function imageKey(page, path) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of `${page}|${path}`) { const c = ch.codePointAt(0); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return "img-" + (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
export const publicUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/site-photos/${path.split("/").map(encodeURIComponent).join("/")}`;

function backgroundRules(visit) {
  const walk = (rules, base) => { for (const r of rules) { if (r.cssRules && !r.style) walk(r.cssRules, base); else if (r.style && r.style.backgroundImage.includes("url(")) visit(r.style, base); } };
  for (const sheet of document.styleSheets) { try { walk(sheet.cssRules, sheet.href || location.href); } catch { /* another site's stylesheet */ } }
  document.querySelectorAll('[style*="url("]').forEach((n) => n.style.backgroundImage.includes("url(") && visit(n.style, location.href));
}
function apply(rows) {
  const page = pageName(location.pathname), by = new Map();
  for (const r of rows) { if (!by.has(r.spot)) by.set(r.spot, []); by.get(r.spot).push(r); }
  if (!by.size) return;
  const visit = Math.floor(Math.random() * 1e6);
  const pick = (path) => { if (!swappable(path)) return null; const list = by.get(imageKey(page, path)); return list ? list[visit % list.length] : null; };
  document.querySelectorAll("img[src]").forEach((img) => {
    const hit = pick(filePath(img.dataset.swapFrom || img.getAttribute("src"), location.href));
    if (!hit || img.dataset.swapFrom) return;
    img.dataset.swapFrom = img.getAttribute("src");
    img.closest("picture")?.querySelectorAll("source").forEach((x) => x.remove());
    img.removeAttribute("srcset");
    img.addEventListener("error", () => { img.src = img.dataset.swapFrom; }, { once: true });
    img.src = publicUrl(hit.path);
    if (hit.alt) img.alt = hit.alt;
  });
  backgroundRules((style, base) => {
    const next = style.backgroundImage.replace(/url\((["']?)(.*?)\1\)/g, (all, q, url) => { const hit = pick(filePath(url, base)); return hit ? `url("${publicUrl(hit.path)}")` : all; });
    if (next !== style.backgroundImage) style.setProperty("background-image", next, style.getPropertyPriority("background-image"));
  });
}
async function run() {
  let cached = null;
  try { cached = JSON.parse(sessionStorage.getItem(CACHE)); } catch { /* storage blocked */ }
  if (Array.isArray(cached)) apply(cached);
  try {
    const q = new URLSearchParams({ select: "spot,path,alt,focus", spot: "like.img-*", active: "eq.true", order: "sort_order.asc,created_at.asc" });
    const res = await fetch(`${SUPABASE_URL}/rest/v1/site_photos?${q}`, { headers: { apikey: PUBLISHABLE_KEY, Accept: "application/json" } });
    if (!res.ok) return;
    const rows = await res.json();
    try { sessionStorage.setItem(CACHE, JSON.stringify(rows)); } catch { /* storage blocked */ }
    if (!Array.isArray(cached)) apply(rows);
  } catch { /* offline: originals stay */ }
}
if (!document.getElementById("panel-photos")) run();
