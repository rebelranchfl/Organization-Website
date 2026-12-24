// Back office: Site Photos tab (owner only). Upload, describe, focus, order, hide and delete the photos that
// public photo areas show (assets/js/site-photos.js).
// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Owner decision 2026-12-24: photos are cleaned up in the browser before upload: turned the right way up,
// shrunk to 1600 px on the long side, saved as WebP (JPEG if the browser can't make WebP), and stripped of
// hidden photo data such as GPS location (redrawing the photo keeps only the picture).
// Security: storage and table writes are allowed only for the owner account (private.is_admin() in RLS).
import { supabase, SUPABASE_URL } from "../supabase-client.js";

const BUCKET = "site-photos";
const SPOTS = [{ id: "pig-adventures", label: "Pig Adventures (Experiences page)" }];
const LONG_SIDE = 1600;
const FOCUS = [["top", "Top (keep heads in view)"], ["center", "Center"], ["bottom", "Bottom"]];
let el, fill, notice, openDialog, closeDialog;
const st = { spot: SPOTS[0].id, photos: [] };

const publicUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;

export async function renderSitePhotos(helpers) {
  ({ el, fill, notice, openDialog, closeDialog } = helpers);
  const p = document.getElementById("panel-photos");
  p.textContent = "Loading…";
  await load();
  draw(p);
}

async function load() {
  const { data, error } = await supabase.from("site_photos").select("id,path,alt,focus,width,height,sort_order,active,created_at")
    .eq("spot", st.spot).order("sort_order").order("created_at");
  if (error) { notice(error.message, "error"); st.photos = []; return; }
  st.photos = data || [];
}

function draw(p) {
  const spot = el("select", { onchange: async (e) => { st.spot = e.target.value; await load(); draw(p); } },
    ...SPOTS.map((s) => el("option", { value: s.id, selected: s.id === st.spot }, s.label)));
  const shown = st.photos.filter((x) => x.active).length;
  fill(p,
    el("h2", {}, "Site photos"),
    el("p", { class: "muted" }, "Photos you add here show on the website in the photo area you pick. With two or more, they take turns, and visitors can pause them. With none, the photo area doesn't show at all. Everything here can be seen by anyone who visits the page, so only add photos you have chosen to publish."),
    el("div", { class: "filters" }, el("label", { class: "field" }, "Photo area", spot)),
    el("p", { class: "hint" }, shown ? `${shown} photo(s) showing on the website.` : "No photos showing. The photo area is hidden on the website."),
    uploadForm(p),
    list(p));
}

function uploadForm(p) {
  const files = el("input", { type: "file", multiple: true, accept: "image/*", required: true });
  const alt = el("input", { type: "text", maxlength: "200", placeholder: "For example: a pig rolling over for a belly rub" });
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
        const img = await prepare(f);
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
async function prepare(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { throw new Error(`${file.name} can't be read here. Save it as a JPG or PNG and try again (on iPhone: Settings, Camera, Formats, Most Compatible).`); }
  const scale = Math.min(1, LONG_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  c.getContext("2d").drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const toBlob = (type, q) => new Promise((r) => c.toBlob(r, type, q));
  let blob = await toBlob("image/webp", 0.82);
  if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg", 0.85);
  if (!blob) throw new Error(`${file.name} couldn't be prepared.`);
  if (blob.size > 5 * 1024 * 1024) throw new Error(`${file.name} is still over 5 MB after shrinking.`);
  return { blob, width: w, height: h, ext: blob.type === "image/webp" ? "webp" : "jpg" };
}

function list(p) {
  if (!st.photos.length) return el("p", { class: "muted" }, "No photos in this area yet.");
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
        el("img", { src: publicUrl(x.path), alt: x.alt || "", loading: "lazy", style: `width:100%;aspect-ratio:4/5;object-fit:cover;object-position:${pos};border-radius:8px;${x.active ? "" : "opacity:.45"}` }),
        el("p", { class: "small muted" }, `${i + 1} of ${st.photos.length} · ${x.width}×${x.height} · ${x.width >= x.height ? "horizontal" : "vertical"}${x.active ? "" : " · hidden"}`),
        el("label", { class: "field" }, "Description", alt),
        el("label", { class: "field" }, "Focus point", focus),
        el("div", { class: "row-actions tight" },
          el("button", { class: "btn small", type: "button", disabled: i === 0, "aria-label": "Move earlier", onclick: () => move(i, -1) }, "↑ Earlier"),
          el("button", { class: "btn small", type: "button", disabled: i === st.photos.length - 1, "aria-label": "Move later", onclick: () => move(i, 1) }, "↓ Later"),
          el("button", { class: "btn small", type: "button", onclick: () => save(x.id, { active: !x.active }, x.active ? "Photo hidden from the website." : "Photo showing on the website.") }, x.active ? "Hide" : "Show"),
          el("button", { class: "btn small danger", type: "button", onclick: () => remove(x) }, "Delete")));
    }));
}
