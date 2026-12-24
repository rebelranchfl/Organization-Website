// RRM Back Office — Organization Records tab (owner only).
// AI-Agent: Claude (claude-opus-5-5) · Session: Business Org — FFN governing documents and org records (2026-12-19)
// Files go to the private `org-records` storage bucket at a permanent path (records/<uuid>/<name>) and are
// never moved. "Folders" are the record's category in rrm_operations.org_records. Every read and write goes
// through the rrm_bo_records_* database functions and admin-only storage policies; nothing here is a
// security boundary. Agents file Inbox records with rrm_operations.agent_file_record (see
// docs/rrm-back-office/org-records-agent-procedure.md).
import { supabase } from "../supabase-client.js";

const BUCKET = "org-records";
const TZ = "America/New_York";
export const FOLDERS = [
  ["inbox", "Inbox (waiting to be filed)"],
  ["formation", "Formation and state filings"],
  ["irs", "IRS and tax"],
  ["governance", "Governance: bylaws, resolutions, minutes, policies"],
  ["banking", "Banking and finance"],
  ["trusts", "Trusts"],
  ["insurance", "Insurance"],
  ["agreements", "Agreements and contracts"],
  ["property", "Property, vehicles and titles"],
  ["compliance", "Licenses, permits and compliance"],
  ["other", "Other"],
];
const folderName = (c) => (FOLDERS.find((f) => f[0] === c) || [c, c])[1];
const STATUS = {
  inbox: ["yellow", "Inbox"], filed: ["green", "Filed"],
  needs_owner: ["orange", "Needs your review"], archived: ["gray", "Archived"],
};
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.docx,.xlsx,.txt";
const st = { data: null, filter: { folder: "", status: "active", q: "" } };

let el, fill, notice, openDialog, closeDialog, group, groupBy;

async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || "Request failed");
  return data;
}
const fmtDate = (d) => {
  if (!d) return "—";
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day, 12)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
const fmtWhen = (ts) => (ts ? new Date(ts).toLocaleString("en-US", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" }) : "—");
const size = (b) => (b == null ? "" : b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
const safeName = (n) => (n.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_").slice(-120) || "file");
const tag = (status) => { const [c, t] = STATUS[status] || ["gray", status]; return el("span", { class: "tag c-" + c }, t); };

function folderSelect(value, includeAll) {
  return el("select", {}, (includeAll ? [["", "All folders"], ...FOLDERS] : FOLDERS).map(([v, t]) => {
    const o = el("option", { value: v }, t); if (v === value) o.selected = true; return o;
  }));
}
function entitySelect(value) {
  return el("select", {}, [["", "Not one organization"], ...(st.data?.entities || []).map((e) => [e.code, `${e.code} — ${e.name}`])].map(([v, t]) => {
    const o = el("option", { value: v }, t); if ((value || "") === v) o.selected = true; return o;
  }));
}

export async function renderRecords(helpers) {
  ({ el, fill, notice, openDialog, closeDialog, group, groupBy } = helpers);
  const p = document.getElementById("panel-records");
  p.textContent = "Loading…";
  try { st.data = await rpc("rrm_bo_records_list"); } catch (e) { p.textContent = ""; return notice(e.message, "error"); }
  draw(p);
}

function draw(p) {
  const recs = st.data.records || [];
  const review = recs.filter((r) => r.status === "needs_owner");
  const inbox = recs.filter((r) => r.status === "inbox");
  const list = el("div", { id: "records-list" });
  fill(p,
    el("h2", {}, "Organization records"),
    el("p", { class: "muted" }, "Private documents such as EIN letters, articles, bylaws, resolutions, insurance and agreements. Only the owner account can see this. Each file is stored once and never moved; choosing a folder only changes its label, so nothing can be lost when it is re-filed."),
    group("records-upload", "Upload documents", null, false, uploadForm()),
    review.length ? el("p", { class: "hint" }, `${review.length} record(s) need your review (an agent was unsure, or the document may hold sensitive numbers).`) : null,
    inbox.length ? el("p", { class: "hint" }, `${inbox.length} record(s) in the Inbox are waiting for an agent (or you) to file them.`) : null,
    filters(list),
    list,
    unregistered());
  drawList();
}

function uploadForm() {
  const files = el("input", { type: "file", multiple: true, accept: ACCEPT, required: true });
  const folder = folderSelect("inbox");
  const entity = entitySelect("");
  const title = el("input", { type: "text", maxlength: "200", placeholder: "Leave blank to use the file name" });
  const docDate = el("input", { type: "date" });
  const original = el("input", { type: "text", maxlength: "300", placeholder: "For example: blue binder, office shelf" });
  const summary = el("textarea", { maxlength: "2000", placeholder: "Optional: what this document is or proves" });
  const submit = el("button", { class: "btn primary", type: "submit" }, "Upload");
  const form = el("form", { class: "panel inset" },
    el("p", { class: "muted" }, "Leave the folder on Inbox and an agent will read, name and file it for you. Or pick the folder yourself. Do not upload Social Security numbers, full bank or card numbers, or passwords."),
    el("div", { class: "filters" },
      el("label", { class: "field" }, "Files (PDF, photo, Word, Excel or text; up to 25 MB each)", files),
      el("label", { class: "field" }, "Folder", folder),
      el("label", { class: "field" }, "Organization", entity),
      el("label", { class: "field" }, "Document date", docDate)),
    el("div", { class: "filters" },
      el("label", { class: "field", style: "flex:1" }, "Title (one file only)", title),
      el("label", { class: "field", style: "flex:1" }, "Where the paper original is kept", original)),
    el("label", { class: "field" }, "Notes", summary),
    el("div", { class: "row-actions" }, submit));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const list = [...files.files];
    if (!list.length) return notice("Choose at least one file.", "error");
    if (list.some((f) => f.size > 26214400)) return notice("Each file must be 25 MB or smaller.", "error");
    submit.disabled = true;
    let ok = 0;
    for (const f of list) {
      notice(`Uploading ${f.name}…`);
      const path = `records/${crypto.randomUUID()}/${safeName(f.name)}`;
      const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined, upsert: false });
      if (up.error) { notice(`${f.name}: upload failed (${up.error.message}).`, "error"); continue; }
      try {
        await rpc("rrm_bo_records_register", {
          p_storage_path: path,
          p_title: list.length === 1 && title.value.trim() ? title.value.trim() : f.name.replace(/\.[^.]+$/, ""),
          p_category: folder.value, p_entity_code: entity.value || null, p_doc_date: docDate.value || null,
          p_summary: summary.value || null, p_original_location: original.value || null, p_original_filename: f.name,
        });
        ok++;
      } catch (e) {
        notice(`${f.name} was stored but not listed (${e.message}). It appears under "Files not yet listed" below.`, "error");
      }
    }
    submit.disabled = false;
    await renderRecords({ el, fill, notice, openDialog, closeDialog, group, groupBy });
    if (ok) notice(`Uploaded ${ok} of ${list.length} file(s)${folder.value === "inbox" ? " to the Inbox" : ""}.`, "success");
  });
  return form;
}

function filters(list) {
  const counts = {};
  for (const r of st.data.records) if (r.status !== "archived") counts[r.category] = (counts[r.category] || 0) + 1;
  const folder = el("select", { onchange: (e) => { st.filter.folder = e.target.value; drawList(); } },
    [["", "All folders"], ...FOLDERS].map(([v, t]) => { const o = el("option", { value: v }, v ? `${t} (${counts[v] || 0})` : t); if (st.filter.folder === v) o.selected = true; return o; }));
  const status = el("select", { onchange: (e) => { st.filter.status = e.target.value; drawList(); } },
    [["active", "Not archived"], ["needs_owner", "Needs your review"], ["inbox", "Inbox only"], ["archived", "Archived"], ["all", "Everything"]]
      .map(([v, t]) => { const o = el("option", { value: v }, t); if (st.filter.status === v) o.selected = true; return o; }));
  return el("div", { class: "filters" },
    el("label", { class: "field" }, "Folder", folder),
    el("label", { class: "field" }, "Show", status),
    el("label", { class: "field" }, "Search", el("input", { type: "search", value: st.filter.q, oninput: (e) => { st.filter.q = e.target.value; drawList(); } })),
    el("button", { class: "btn", type: "button", onclick: () => renderRecords({ el, fill, notice, openDialog, closeDialog, group, groupBy }) }, "Refresh"));
}

function drawList() {
  const box = document.getElementById("records-list");
  if (!box) return;
  const f = st.filter;
  const rows = st.data.records.filter((r) =>
    (!f.folder || r.category === f.folder) &&
    (f.status === "all" || (f.status === "active" ? r.status !== "archived" : r.status === f.status)) &&
    (!f.q || [r.title, r.summary, r.original_filename, r.entity_code].join(" ").toLowerCase().includes(f.q.toLowerCase())));
  if (!rows.length) return fill(box, el("p", { class: "hint" }, "No records match."));
  const table = (rows) => el("div", { class: "table-wrap" }, el("table", {},
    el("thead", {}, el("tr", {}, ["Document", "Org", "Doc date", "Status", "Filed by", ""].map((h) => el("th", {}, h)))),
    el("tbody", {}, rows.map((r) => el("tr", {},
      el("td", {}, el("strong", {}, r.title), el("div", { class: "muted small" }, [r.original_filename, size(r.size_bytes), r.file_present ? "" : "FILE MISSING"].filter(Boolean).join(" · ")),
        r.summary ? el("div", { class: "small" }, r.summary) : null,
        r.sensitive_note ? el("div", { class: "small warn" }, "Sensitive: " + r.sensitive_note) : null),
      el("td", {}, r.entity_code || "—"),
      el("td", {}, fmtDate(r.doc_date)),
      el("td", {}, tag(r.status)),
      el("td", { class: "small" }, r.filed_by ? `${r.filed_by}, ${fmtWhen(r.filed_at)}` : "Not filed yet"),
      el("td", {}, el("div", { class: "row-actions tight" },
        r.file_present ? el("button", { class: "btn small", type: "button", onclick: () => openFile(r) }, "Open") : null,
        el("button", { class: "btn small", type: "button", onclick: () => editRecord(r) }, r.status === "needs_owner" ? "Review" : "Edit"),
        r.status === "archived"
          ? el("button", { class: "btn small", type: "button", onclick: () => restore(r) }, "Restore")
          : el("button", { class: "btn small", type: "button", onclick: () => archive(r) }, "Archive"),
        ["archived", "inbox", "needs_owner"].includes(r.status) ? el("button", { class: "btn small danger", type: "button", onclick: () => remove(r) }, "Delete") : null)))))));
  const order = FOLDERS.map((x) => x[0]);
  fill(box, ...groupBy(rows, (r) => r.category).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([cat, list]) =>
    group("records/" + cat, folderName(cat), list.length, !!f.q || !!f.folder || f.status === "needs_owner" || list.some((r) => r.status === "needs_owner"), table(list))));
}

function unregistered() {
  const u = st.data.unregistered || [];
  if (!u.length) return null;
  return el("div", {}, el("h3", {}, "Files not yet listed"),
    el("p", { class: "muted" }, "These files are in storage but have no record (usually an interrupted upload). List them so an agent can file them, or delete them."),
    el("div", { class: "today-list" }, u.map((x) => el("div", { class: "today-row c-orange" },
      el("div", {}, el("div", { class: "t" }, x.storage_path.replace(/^.*\//, "")), el("div", { class: "m" }, `${size(x.size_bytes)} · uploaded ${fmtWhen(x.uploaded_at)}`)),
      el("div", { class: "actions" },
        el("button", { class: "btn small", type: "button", onclick: async () => {
          try { await rpc("rrm_bo_records_register", { p_storage_path: x.storage_path, p_title: x.storage_path.replace(/^.*\//, "").replace(/\.[^.]+$/, "") }); notice("Listed in the Inbox.", "success"); renderRecords({ el, fill, notice, openDialog, closeDialog, group, groupBy }); }
          catch (e) { notice(e.message, "error"); } } }, "List in Inbox"),
        el("button", { class: "btn small danger", type: "button", onclick: async () => {
          if (!confirm("Delete this file from storage permanently?")) return;
          const { error } = await supabase.storage.from(BUCKET).remove([x.storage_path]);
          if (error) return notice(error.message, "error");
          notice("File deleted.", "success"); renderRecords({ el, fill, notice, openDialog, closeDialog, group, groupBy });
        } }, "Delete"))))));
}

async function openFile(r) {
  const win = window.open("about:blank", "_blank");
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(r.storage_path, 120);
  if (error || !data?.signedUrl) { if (win) win.close(); return notice(error?.message || "Could not open the file.", "error"); }
  if (win) win.location = data.signedUrl; else location.assign(data.signedUrl);
}

function editRecord(r) {
  const title = el("input", { type: "text", maxlength: "200", value: r.title, required: true });
  const folder = folderSelect(r.category);
  const entity = entitySelect(r.entity_code);
  const docDate = el("input", { type: "date", value: r.doc_date || "" });
  const summary = el("textarea", { maxlength: "2000" }, r.summary || "");
  const original = el("input", { type: "text", maxlength: "300", value: r.original_location || "" });
  const sensitive = el("input", { type: "text", maxlength: "500", value: r.sensitive_note || "", placeholder: "Leave blank if nothing sensitive" });
  const form = el("form", {},
    el("h2", { id: "dialog-title" }, r.status === "needs_owner" ? "Review this record" : "Edit record"),
    r.status === "needs_owner" ? el("p", { class: "hint" }, "An agent flagged this for you. Check the details, clear the sensitive note if it is fine to keep, and save to mark it filed.") : null,
    el("label", { class: "field" }, "Title", title),
    el("div", { class: "filters" }, el("label", { class: "field" }, "Folder", folder), el("label", { class: "field" }, "Organization", entity), el("label", { class: "field" }, "Document date", docDate)),
    el("label", { class: "field" }, "What it is or proves", summary),
    el("label", { class: "field" }, "Where the paper original is kept", original),
    el("label", { class: "field" }, "Sensitive note", sensitive),
    el("p", { class: "muted small" }, `Stored as ${r.storage_path} · added ${fmtWhen(r.created_at)}${r.archived_reason ? " · archived: " + r.archived_reason : ""}`),
    el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "submit" }, "Save"), el("button", { class: "btn", type: "button", onclick: closeDialog }, "Cancel")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      await rpc("rrm_bo_records_update", { p_id: r.id, p_title: title.value, p_category: folder.value, p_entity_code: entity.value || null,
        p_doc_date: docDate.value || null, p_summary: summary.value || null, p_original_location: original.value || null, p_sensitive_note: sensitive.value || null });
      closeDialog(); notice("Saved.", "success"); renderRecords({ el, fill, notice, openDialog, closeDialog, group, groupBy });
    } catch (e) { notice(e.message, "error"); }
  });
  openDialog(form);
}

function archive(r) {
  const reason = el("textarea", { maxlength: "300", placeholder: "For example: replaced by a newer copy, uploaded by mistake" });
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Archive: " + r.title),
    el("p", { class: "muted" }, "Archived records are hidden from the normal list but kept, with your reason. You can restore them."),
    el("label", { class: "field" }, "Reason (optional)", reason),
    el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "submit" }, "Archive"), el("button", { class: "btn", type: "button", onclick: closeDialog }, "Cancel")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try { await rpc("rrm_bo_records_archive", { p_id: r.id, p_reason: reason.value.trim() || "No reason given" }); closeDialog(); notice("Archived.", "success"); renderRecords({ el, fill, notice, openDialog, closeDialog, group, groupBy }); }
    catch (e) { notice(e.message, "error"); }
  });
  openDialog(form);
}

async function restore(r) {
  try { await rpc("rrm_bo_records_restore", { p_id: r.id }); notice("Restored.", "success"); renderRecords({ el, fill, notice, openDialog, closeDialog, group, groupBy }); }
  catch (e) { notice(e.message, "error"); }
}

function remove(r) {
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Delete permanently: " + r.title),
    el("p", { class: "hint" }, "This removes the file for good. The change history keeps a note that it existed, but the document itself cannot be recovered. To keep it but hide it, use Archive instead."),
    el("div", { class: "row-actions" }, el("button", { class: "btn danger", type: "submit" }, "Delete permanently"), el("button", { class: "btn", type: "button", onclick: closeDialog }, "Cancel")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      const path = await rpc("rrm_bo_records_delete", { p_id: r.id, p_confirm_title: r.title });
      const { error } = await supabase.storage.from(BUCKET).remove([path]);
      closeDialog();
      notice(error ? `Record removed, but the file could not be deleted (${error.message}). It will show under "Files not yet listed".` : "Deleted.", error ? "error" : "success");
      renderRecords({ el, fill, notice, openDialog, closeDialog, group, groupBy });
    } catch (e) { notice(e.message, "error"); }
  });
  openDialog(form);
}
