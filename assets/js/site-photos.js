// Site photos: a photo area that shows the photos the owner uploads in the back office (Site Photos tab).
// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Owner decision 2026-12-24: cycle through the photos in the folder; hide the area when the folder is empty;
// photos fill the frame and are trimmed around a focus point (top, center, bottom).
// Motion follows docs/rrm-visual-rules.md "Motion and animation" and "Transition standard": timing from
// assets/css/rrm-motion.css (load it on the page), a visible Pause/Play button (WCAG 2.2.2), no autoplay when the
// visitor asks to reduce motion (they see the first photo and can press Play), and the frame's space is reserved.
//
// Use:  <figure class="site-photos" data-site-photos="pig-adventures" hidden></figure>
//       <script type="module" src="assets/js/site-photos.js"></script>
// Optional: data-ratio="4 / 5" (desktop frame shape; phones use a square), data-interval="5000" (ms).
// The nearest [data-site-photos-host] gets the class "has-site-photos" when photos show, so its layout can widen the text when there are none.
// Reads only active rows through the public API (row-level security allows anon reads of active photos only).

const SUPABASE_URL = "https://dfrwxpuojeiykaignyny.supabase.co";
const PUBLISHABLE_KEY = "sb_publishable_Ts45JL34s7yFGW5hlI0pUA_-HRUt18a"; // public browser key, same as assets/js/supabase-client.js
const FOCUS = { top: "50% 18%", center: "50% 50%", bottom: "50% 82%" };

const css = `
.site-photos{position:relative;margin:0;width:100%;aspect-ratio:var(--site-photos-ratio,4 / 5);overflow:hidden;border:1px solid var(--support-border,#4A7C59);border-radius:20px;background:var(--surface-dark,#1D3D24)}
.site-photos[hidden]{display:none!important}
.site-photos img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity var(--rrm-motion-slow,600ms) var(--rrm-ease-standard,cubic-bezier(.2,0,0,1))}
.site-photos__toggle{position:absolute;right:12px;bottom:12px;z-index:2;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0;border:1px solid rgba(240,237,216,.55);border-radius:50%;background:rgba(5,8,6,.62);color:#F0EDD8;cursor:pointer}
.site-photos__toggle:focus-visible{outline:3px solid var(--gold-bright,#EF9F27);outline-offset:2px}
.site-photos__toggle svg{width:18px;height:18px}
.site-photos img.is-on{opacity:1}
@media (max-width:760px){.site-photos{aspect-ratio:1 / 1}}
`;

function addStyle() {
  if (document.getElementById("site-photos-style")) return;
  const s = document.createElement("style");
  s.id = "site-photos-style";
  s.textContent = css;
  document.head.append(s);
}

const publicUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/site-photos/${path.split("/").map(encodeURIComponent).join("/")}`;

async function fetchPhotos(spot) {
  const q = new URLSearchParams({ select: "path,alt,focus,width,height", spot: `eq.${spot}`, active: "eq.true", order: "sort_order.asc,created_at.asc" });
  const res = await fetch(`${SUPABASE_URL}/rest/v1/site_photos?${q}`, { headers: { apikey: PUBLISHABLE_KEY, Accept: "application/json" } });
  if (!res.ok) throw new Error(`site photos ${res.status}`);
  return res.json();
}

async function mount(fig) {
  const spot = fig.dataset.sitePhotos;
  if (!/^[a-z0-9-]{1,40}$/.test(spot || "")) return;
  let photos = [];
  try { photos = await fetchPhotos(spot); } catch { photos = []; }
  const host = fig.closest("[data-site-photos-host]");
  if (!photos.length) { fig.hidden = true; host?.classList.remove("has-site-photos"); return; }

  if (fig.dataset.ratio) fig.style.setProperty("--site-photos-ratio", fig.dataset.ratio);
  const imgs = photos.map((p, i) => {
    const img = document.createElement("img");
    img.src = publicUrl(p.path);
    img.alt = i === 0 ? p.alt || "" : "";
    img.dataset.alt = p.alt || "";
    if (p.width && p.height) { img.width = p.width; img.height = p.height; }
    img.loading = i === 0 ? "eager" : "lazy";
    img.decoding = "async";
    img.style.objectPosition = FOCUS[p.focus] || FOCUS.center;
    if (i === 0) img.classList.add("is-on"); else img.setAttribute("aria-hidden", "true");
    return img;
  });
  fig.replaceChildren(...imgs);
  fig.hidden = false;
  host?.classList.add("has-site-photos");
  if (imgs.length < 2) return;

  let at = 0, timer = null, paused = false;
  const every = Math.max(3000, Number(fig.dataset.interval) || 5000);
  const show = (n) => {
    imgs[at].classList.remove("is-on"); imgs[at].setAttribute("aria-hidden", "true"); imgs[at].alt = "";
    at = n;
    imgs[at].classList.add("is-on"); imgs[at].removeAttribute("aria-hidden"); imgs[at].alt = imgs[at].dataset.alt;
  };
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "site-photos__toggle";
  const stop = () => { clearInterval(timer); timer = null; };
  const draw = () => { const on = !!timer; btn.innerHTML = on ? PAUSE : PLAY; btn.setAttribute("aria-label", on ? "Pause photos" : "Play photos"); };
  const start = () => { stop(); if (!paused && !document.hidden) timer = setInterval(() => show((at + 1) % imgs.length), every); draw(); };
  btn.addEventListener("click", () => { paused = !!timer; if (paused) { stop(); draw(); } else start(); });
  fig.append(btn);
  // Reduced motion: no autoplay; the visitor can still press Play.
  paused = motion.matches;
  motion.addEventListener("change", () => { paused = motion.matches; start(); });
  document.addEventListener("visibilitychange", start);
  start();
}

addStyle();
document.querySelectorAll("[data-site-photos]").forEach(mount);
