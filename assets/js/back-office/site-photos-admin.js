// Back office: Site Photos tab (owner only). Upload, describe, focus, order, hide and delete the photos that
// public photo areas show (assets/js/site-photos.js).
// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Owner decision 2026-12-24: photos are cleaned up in the browser before upload: turned the right way up,
// shrunk to 1600 px on the long side, saved as WebP (JPEG if the browser can't make WebP), and stripped of
// hidden photo data such as GPS location (redrawing the photo keeps only the picture).
// Security: storage and table writes are allowed only for the owner account (private.is_admin() in RLS).
// Updated by Claude (claude-opus-5-6), Session: Back office select all, normal days and extra time (2026-12-24):
// every picture on the public pages can be replaced here (assets/js/site-image-swap.js shows the replacement).
import { supabase, SUPABASE_URL } from "../supabase-client.js";
import { pageName, filePath, swappable, imageKey } from "../site-image-swap.js";

const BUCKET = "site-photos";
const SPOTS = [{ id: "pig-adventures", label: "Pig Adventures (Experiences page)" }];
const LONG_SIDE = 1600;
const FOCUS = [["top", "Top (keep heads in view)"], ["center", "Center"], ["bottom", "Bottom"]];
// Public pages whose pictures can be replaced. Drafts and pages on hold are left out.
const PAGES = [
  ["index.html", "Home"], ["programs.html", "Programs"], ["experiences.html", "Experiences"], ["roots-boots-animal-poops.html", "Roots, Boots & Animal Poops"],
  ["small-space-growing.html", "Small Space Growing"], ["rebel-ranch-academy.html", "Rebel Ranch Academy"],
  ["creation.html", "Creation Station"], ["creation-station-experience.html", "Creation Station: experience"], ["creation-station-live-classes.html", "Creation Station: live classes"], ["creation-station-membership.html", "Creation Station: membership"],
  ["marketplace.html", "Rebel Ranch Local"], ["business-fixes.html", "Business Freedom"], ["business-time.html", "Business: time"], ["business-leads.html", "Business: leads"], ["business-money-leaks.html", "Business: money leaks"],
  ["business-visibility.html", "Business: visibility"], ["business-payment-processing.html", "Business: payments"], ["business-ai-workforce.html", "Business: AI workforce"],
  ["movement.html", "Movement"], ["support.html", "Support"], ["merch.html", "Merch"],
];
let el, fill, notice, openDialog, closeDialog, group;
const st = { spot: SPOTS[0].id, photos: [], image: null, counts: {} };

const publicUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;

export async function renderSitePhotos(helpers) {
  ({ el, fill, notice, openDialog, closeDialog, group } = helpers);
  const p = document.getElementById("panel-photos");
  p.textContent = "Loading…";
  st.image = null; st.spot = SPOTS[0].id;
  await Promise.all([load(), loadCounts()]);
  draw(p);
}

async function load() {
  const { data, error } = await supabase.from("site_photos").select("id,path,alt,focus,width,height,sort_order,active,created_at")
    .eq("spot", st.spot).order("sort_order").order("created_at");
  if (error) { notice(error.message, "error"); st.photos = []; return; }
  st.photos = data || [];
}

async function loadCounts() {
  const { data, error } = await supabase.from("site_photos").select("spot,path,active,sort_order").like("spot", "img-%").eq("active", true).order("sort_order");
  st.counts = {};
  if (error) return notice(error.message, "error");
  for (const r of data || []) (st.counts[r.spot] ||= []).push(r.path);
}

// Read a public page and list the pictures on it (photos in the page, and photos used as backgrounds).
async function findImages(file) {
  const base = new URL(file, location.href).href, page = pageName(new URL(base).pathname);
  const get = async (url) => { const res = await fetch(url, { cache: "no-cache" }); if (!res.ok) throw new Error(`${file} could not be read (${res.status}).`); return res.text(); };
  const doc = new DOMParser().parseFromString(await get(base), "text/html");
  const found = new Map();
  const add = (url, from, alt, background) => { const path = filePath(url, from); if (swappable(path) && !found.has(path)) found.set(path, { path, alt, background, page, key: imageKey(page, path), label: decodeURIComponent(path.split("/").pop()).replace(/\.\w+$/, "").replace(/[-_]+/g, " ") }); };
  doc.querySelectorAll("img[src]").forEach((i) => add(i.getAttribute("src"), base, i.getAttribute("alt") || "", false));
  const urls = (css, from) => { for (const m of css.matchAll(/url\((["']?)(.*?)\1\)/g)) if (!m[2].startsWith("data:")) add(m[2], from, "", true); };
  doc.querySelectorAll("style").forEach((x) => urls(x.textContent, base));
  doc.querySelectorAll('[style*="url("]').forEach((x) => urls(x.getAttribute("style"), base));
  for (const l of doc.querySelectorAll('link[rel="stylesheet"][href]')) {
    const u = new URL(l.getAttribute("href"), base);
    if (u.origin === location.origin) urls(await get(u.href), u.href);
  }
  return [...found.values()];
}
const originalUrl = (path) => path.split("/").map(encodeURIComponent).join("/");

function pageGroups(p) {
  return PAGES.map(([file, label]) => {
    const body = el("div", { class: "photo-grid" }, el("p", { class: "muted" }, "Loading…"));
    const g = group("photos/" + file, label, null, false, body);
    let started = false;
    const start = async () => {
      if (!g.open || started) return;
      started = true;
      try {
        const list = await findImages(file);
        fill(body, ...(list.length ? list.map((x) => { const mine = st.counts[x.key];
          return el("button", { class: "photo-tile", type: "button", onclick: async () => { st.image = { ...x, pageLabel: label }; st.spot = x.key; await load(); draw(p); p.scrollIntoView({ block: "start" }); } },
            el("img", { src: mine ? publicUrl(mine[0]) : originalUrl(x.path), alt: "", loading: "lazy" }), el("span", {}, x.label),
            el("span", { class: "muted small" }, mine ? (mine.length > 1 ? `Your photos (${mine.length})` : "Your photo") : "Original")); })
          : [el("p", { class: "muted" }, "No photos on this page, only logos or icons.")]));
      } catch (e) { started = false; fill(body, el("p", { class: "hint" }, e.message)); }
    };
    g.addEventListener("toggle", start); start();
    return g;
  });
}

function drawImage(p) {
  const x = st.image, shown = st.photos.filter((y) => y.active).length;
  fill(p,
    el("div", { class: "row-actions" }, el("button", { class: "btn", type: "button", onclick: async () => { st.image = null; st.spot = SPOTS[0].id; await Promise.all([load(), loadCounts()]); draw(p); } }, "‹ All photos")),
    el("h2", {}, sentenceCase(x.label)),
    el("p", { class: "muted" }, `${x.pageLabel} page. ${shown === 0 ? "The original is showing. Add a photo to replace it." : shown === 1 ? "Your photo is showing. Hide or delete it to bring the original back." : `Your ${shown} photos take turns: visitors see a different one each visit.`} Anyone can see photos added here.`),
    el("img", { src: originalUrl(x.path), alt: "Original picture", style: "max-width:min(320px,100%);max-height:240px;border-radius:8px;display:block" }),
    el("p", { class: "muted small" }, "Original" + (x.background ? "" : ". Your photo is trimmed to this same shape so the page keeps its layout.")),
    uploadForm(p), list(p));
}
const sentenceCase = (t) => t.charAt(0).toUpperCase() + t.slice(1);

function draw(p) {
  if (st.image) return drawImage(p);
  const shown = st.photos.filter((x) => x.active).length;
  fill(p,
    el("h2", {}, "Site photos"),
    el("p", { class: "muted" }, "Open a page, then tap any picture to replace it. Logos and icons are not listed. Changes show on the website right away."),
    ...pageGroups(p),
    group("photos/areas", SPOTS[0].label, shown, false,
      el("p", { class: "muted" }, "This area only shows when it has photos. With two or more, they take turns and visitors can pause them."),
      uploadForm(p), list(p)));
}

function uploadForm(p) {
  const files = el("input", { type: "file", multiple: true, accept: "image/*", required: true });
  const alt = el("input", { type: "text", maxlength: "200", value: st.image?.alt || "", placeholder: "For example: a pig rolling over for a belly rub" });
  const focus = el("select", {}, ...FOCUS.map(([v, t]) => el("option", { value: v, selected: v === "center" }, t)));
  const submit = el("button", { class: "btn primary", type: "submit" }, "Upload");
  const form = el("form", { class: "panel inset" },
    el("h3", {}, "Add photos"),
    el("p", { class: "muted" }, "Pick one or more photos. Each is turned the right way up, made smaller so the page loads fast, and has hidden location data removed before it is saved."),
    el("div", { class: "filters" },
      el("label", { class: "field" }, "Photos", files),
      el("label", { class: "field" }, "Describe the photo (read aloud to visitors who can't see it)", alt),
      el("label", { class: "field" }, "Focus point", focus)),
    el("div", { class: "row-actions" }, submit));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const chosen = [...(files.files || [])];
    if (!chosen.length) return notice("Choose at least one photo.", "error");
    submit.disabled = true;
    let next = st.photos.reduce((m, x) => Math.max(m, x.sort_order), 0);
    let done = 0;
    try {
      for (const f of chosen) {
        notice(`Preparing ${f.name}…`);
        const img = await prepare(f, st.image && !st.image.background ? await originalRatio(st.image.path) : null, focus.value);
        const path = `${st.spot}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${img.ext}`;
        const up = await supabase.storage.from(BUCKET).upload(path, img.blob, { contentType: img.blob.type, cacheControl: "31536000", upsert: false });
        if (up.error) throw new Error(`${f.name}: ${up.error.message}`);
        const ins = await supabase.from("site_photos").insert({ spot: st.spot, path, alt: alt.value.trim(), focus: focus.value, width: img.width, height: img.height, sort_order: ++next });
        if (ins.error) { await supabase.storage.from(BUCKET).remove([path]); throw new Error(`${f.name}: ${ins.error.message}`); }
        done++;
      }
      notice(`${done} photo(s) added.`, "success");
    } catch (err) {
      notice(`${done ? done + " photo(s) added. " : ""}${err.message}`, "error");
    } finally {
      submit.disabled = false;
      await load(); draw(p);
    }
  });
  return form;
}

// Decode with the photo's own rotation applied, shrink, and re-encode (re-encoding drops EXIF/GPS data).
const originalRatio = (path) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i.naturalWidth / i.naturalHeight); i.onerror = () => no(new Error("The original picture could not be read.")); i.src = originalUrl(path); });
async function prepare(file, ratio, focus) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { throw new Error(`${file.name} can't be read here. Save it as a JPG or PNG and try again (on iPhone: Settings, Camera, Formats, Most Compatible).`); }
  // Trim to the original picture's shape, keeping the chosen focus in view.
  let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
  if (ratio && sw / sh > ratio) { const cut = sh * ratio; sx = (sw - cut) / 2; sw = cut; }
  else if (ratio) { const cut = sw / ratio; sy = (sh - cut) * ({ top: 0.1, bottom: 0.9 }[focus] ?? 0.5); sh = cut; }
  const scale = Math.min(1, LONG_SIDE / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  c.getContext("2d").drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
  bmp.close?.();
  const toBlob = (type, q) => new Promise((r) => c.toBlob(r, type, q));
  let blob = await toBlob("image/webp", 0.82);
  if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg", 0.85);
  if (!blob) throw new Error(`${file.name} couldn't be prepared.`);
  if (blob.size > 5 * 1024 * 1024) throw new Error(`${file.name} is still over 5 MB after shrinking.`);
  return { blob, width: w, height: h, ext: blob.type === "image/webp" ? "webp" : "jpg" };
}

function list(p) {
  if (!st.photos.length) return el("p", { class: "muted" }, "No photos added yet.");
  const save = async (id, patch, okMsg) => {
    const { error } = await supabase.from("site_photos").update(patch).eq("id", id);
    if (error) return notice(error.message, "error");
    if (okMsg) notice(okMsg, "success");
    await load(); draw(p);
  };
  const move = async (i, d) => {
    const a = st.photos[i], b = st.photos[i + d];
    if (!b) return;
    const r1 = await supabase.from("site_photos").update({ sort_order: b.sort_order }).eq("id", a.id);
    const r2 = await supabase.from("site_photos").update({ sort_order: a.sort_order }).eq("id", b.id);
    if (r1.error || r2.error) notice((r1.error || r2.error).message, "error");
    await load(); draw(p);
  };
  const remove = (x) => openDialog(
    el("h2", { id: "dialog-title" }, "Delete this photo?"),
    el("p", {}, "It comes off the website and is deleted for good. It can't be undone. Your original stays wherever you keep it."),
    el("div", { class: "row-actions" },
      el("button", { class: "btn danger", type: "button", onclick: async () => {
        const del = await supabase.storage.from(BUCKET).remove([x.path]);
        if (del.error) return notice(del.error.message, "error");
        const { error } = await supabase.from("site_photos").delete().eq("id", x.id);
        closeDialog();
        if (error) return notice(error.message, "error");
        notice("Photo deleted.", "success");
        await load(); draw(p);
      } }, "Delete photo"),
      el("button", { class: "btn", type: "button", onclick: closeDialog }, "Keep it")));

  return el("div", { class: "cards", style: "display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px" },
    ...st.photos.map((x, i) => {
      const alt = el("input", { type: "text", maxlength: "200", value: x.alt });
      alt.addEventListener("change", () => save(x.id, { alt: alt.value.trim() }, "Description saved."));
      const focus = el("select", { onchange: (e) => save(x.id, { focus: e.target.value }, "Focus point saved.") },
        ...FOCUS.map(([v, t]) => el("option", { value: v, selected: v === x.focus }, t)));
      const pos = { top: "50% 18%", center: "50% 50%", bottom: "50% 82%" }[x.focus];
      return el("div", { class: "panel inset", style: "margin:0;display:flex;flex-direction:column;gap:10px" },
        el("img", { src: publicUrl(x.path), alt: x.alt || "", loading: "lazy", style: `width:100%;aspect-ratio:${st.image ? x.width + "/" + x.height : "4/5"};object-fit:cover;object-position:${pos};border-radius:8px;${x.active ? "" : "opacity:.45"}` }),
        el("p", { class: "small muted" }, `${i + 1} of ${st.photos.length} · ${x.width}×${x.height} · ${x.width >= x.height ? "horizontal" : "vertical"}${x.active ? "" : " · hidden"}`),
        el("label", { class: "field" }, "Description", alt),
        st.image ? null : el("label", { class: "field" }, "Focus point", focus),
        el("div", { class: "row-actions tight" },
          el("button", { class: "btn small", type: "button", disabled: i === 0, "aria-label": "Move earlier", onclick: () => move(i, -1) }, "↑ Earlier"),
          el("button", { class: "btn small", type: "button", disabled: i === st.photos.length - 1, "aria-label": "Move later", onclick: () => move(i, 1) }, "↓ Later"),
          el("button", { class: "btn small", type: "button", onclick: () => save(x.id, { active: !x.active }, x.active ? "Photo hidden from the website." : "Photo showing on the website.") }, x.active ? "Hide" : "Show"),
          el("button", { class: "btn small danger", type: "button", onclick: () => remove(x) }, "Delete")));
    }));
}
