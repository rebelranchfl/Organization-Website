// Projects: one view of the existing operations backlog, no duplicate task store.
// AI-Agent: ChatGPT · Session: FFN property and capital expansion (2026-12-28)
import { el, fill, notice, openDialog, closeDialog, group, groupBy } from "./ui.js?v=1";

const LABEL = { open: "Open", waiting: "Waiting", blocked: "Blocked", done: "Done" };
const COLOR = { open: "blue", waiting: "yellow", blocked: "orange", done: "green" };
const WHO = { owner: "Owner", claude: "Claude", "owner + claude": "Owner + Claude", outside: "Outside party", chatgpt: "ChatGPT" };
const fields = (r) => ({ area: r.area, item: r.item, detail: r.detail || null, who: r.who, status: r.status, waiting_on: r.waiting_on || null, link: r.link || null });
const statusTag = (r) => el("span", { class: "tag c-" + COLOR[r.status] }, LABEL[r.status]);
const button = (label, fn, primary = false) => el("button", { class: "btn" + (primary ? " primary" : ""), type: "button", onclick: fn }, label);
const field = (label, input) => el("label", { class: "field" }, label, input);
const valueInput = (tag, props, value) => { const n = el(tag, props); n.value = value || ""; return n; };
const opts = (values, selected) => el("select", {}, Object.entries(values).map(([value, label]) => el("option", { value, selected: value === selected }, label)));
function safeLink(value) {
  if (!value) return null;
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.href : null; } catch { return null; }
}
export function summarize(rows) {
  const count = (s) => rows.filter(r => r.status === s).length;
  return { total: rows.length, done: count("done"), open: count("open"), waiting: count("waiting"), blocked: count("blocked"), next: rows.find(r => r.status === "open") || null };
}
export async function renderProjects({ rpc }) {
  const panel = document.getElementById("panel-projects");
  let rows = [];
  let pending = false;
  const refresh = async () => {
    const result = await rpc("rrm_bo_projects_list");
    if (!Array.isArray(result)) throw new Error("The project list did not load.");
    rows = result;
    draw();
  };
  const save = (old, values) => rpc("rrm_bo_projects_save", { p_id: old?.id || null, p_expected: old || null, p_values: values });
  async function change(old, values, message, undo = false) {
    if (pending) return;
    pending = true;
    let updated;
    try { updated = await save(old, values); }
    catch (err) { notice(err.message, "error"); pending = false; return; }
    if (document.getElementById("dialog").open) closeDialog();
    const undoAction = undo && old ? { label: "Undo", run: () => change(updated, fields(old), "Action reopened.") } : null;
    try { await refresh(); notice(message, "success", undoAction); }
    catch (err) { notice("Saved, but the list could not refresh. Open Projects again. " + err.message, "error", undoAction); }
    finally { pending = false; }
  }
  function more(r) {
    const url = safeLink(r.link);
    openDialog(el("h2", { id: "dialog-title" }, r.item),
      el("p", { class: "muted" }, r.area + " · " + (WHO[r.who] || r.who)), statusTag(r),
      r.detail ? el("p", { class: "project-detail" }, r.detail) : null,
      r.waiting_on ? el("p", { class: "hint" }, "Waiting on: " + r.waiting_on) : null,
      url ? el("p", {}, el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, "Open related record")) : null,
      el("div", { class: "row-actions" },
        r.status !== "done" ? button("Done", () => change(r, { ...fields(r), status: "done" }, "Done: " + r.item, true), true) : button("Reopen", () => change(r, { ...fields(r), status: "open" }, "Reopened: " + r.item), true),
        button("Edit", () => edit(r)), button("Close", closeDialog)));
  }
  function edit(r = null, areaName = "") {
    const groups = [...new Set(rows.map(x => x.area))];
    const area = valueInput("input", { list: "project-names", required: true, maxlength: 160, placeholder: "Existing project or new name" }, r?.area || areaName);
    const title = valueInput("input", { required: true, maxlength: 240, placeholder: "What needs to happen?" }, r?.item);
    const detail = valueInput("textarea", { rows: 4, placeholder: "Optional context or expected result" }, r?.detail);
    const who = opts(WHO, r?.who || "owner");
    const status = opts(LABEL, r?.status || "open");
    const waiting = valueInput("input", { placeholder: "Optional dependency or problem" }, r?.waiting_on);
    const link = valueInput("input", { type: "url", placeholder: "Optional https:// link" }, r?.link);
    const submit = el("button", { class: "btn primary", type: "submit" }, "Save");
    const form = el("form", {}, el("h2", { id: "dialog-title" }, r ? "Edit action" : "Add project action"),
      el("div", { class: "project-form" },
        field("Project", area), el("datalist", { id: "project-names" }, groups.map(g => el("option", { value: g }))),
        field("Action", title),
        group("project-editor-more", "More", null, !!r, field("Details", detail), field("Who", who), field("Status", status), field("Waiting on / problem", waiting), field("Related link", link))),
      el("div", { class: "row-actions" }, submit, button("Cancel", closeDialog)));
    form.addEventListener("submit", async ev => {
      ev.preventDefault();
      if (!area.value.trim() || !title.value.trim()) return notice("Enter a project and action.", "error");
      if (link.value.trim() && !safeLink(link.value.trim())) return notice("Use an http or https link.", "error");
      submit.disabled = true;
      try { await change(r, { area: area.value.trim(), item: title.value.trim(), detail: detail.value.trim() || null, who: who.value, status: status.value, waiting_on: waiting.value.trim() || null, link: link.value.trim() || null }, r ? "Action saved." : "Action added."); }
      finally { submit.disabled = false; }
    });
    openDialog(form);
  }
  function actionRow(r) {
    return el("div", { class: "today-row project-action c-" + COLOR[r.status] },
      el("div", {}, el("button", { class: "card-open", type: "button", onclick: () => more(r) }, el("span", { class: "t" }, r.item), el("span", { class: "m muted small" }, WHO[r.who] || r.who), statusTag(r)), r.waiting_on && r.status !== "done" ? el("p", { class: "small muted project-dependency" }, "Waiting on: " + r.waiting_on) : null),
      el("div", { class: "actions" }, r.status !== "done" ? button("Done", () => change(r, { ...fields(r), status: "done" }, "Done: " + r.item, true), true) : null, button("More", () => more(r))));
  }
  function draw() {
    const groups = groupBy(rows, r => r.area).sort((a, b) => {
      const x = summarize(a[1]), y = summarize(b[1]);
      return Number(y.blocked > 0) - Number(x.blocked > 0) || Number(y.total > y.done) - Number(x.total > x.done);
    });
    const active = groups.filter(([, tasks]) => tasks.some(r => r.status !== "done")).length;
    const summary = summarize(rows);
    const cards = groups.map(([area, tasks]) => {
      const s = summarize(tasks);
      const heading = el("span", { class: "project-heading" }, el("strong", {}, area), el("span", { class: "small muted project-next" }, s.next ? "Next: " + s.next.item : s.blocked ? "Blocked — review needed" : s.waiting ? "Waiting on dependencies" : "All recorded actions done"));
      const labels = [s.done + "/" + s.total + " done", s.waiting ? s.waiting + " waiting" : "", s.blocked ? s.blocked + " blocked" : ""].filter(Boolean).join(" · ");
      const sections = ["blocked", "open", "waiting", "done"].map(st => {
        const items = tasks.filter(r => r.status === st);
        return items.length ? group("projects:" + area + ":" + st, LABEL[st], items.length, st === "blocked" || st === "open", ...items.map(actionRow)) : null;
      });
      return group("projects:" + area, heading, labels, s.blocked > 0, el("div", { class: "row-actions tight" }, button("Add action", () => edit(null, area))), ...sections);
    });
    fill(panel, el("h2", {}, "Projects"),
      el("div", { class: "row-actions tight project-toolbar" }, button("Add project / action", () => edit(), true), button("Refresh", () => refresh().catch(e => notice(e.message, "error")))),
      el("p", { class: "muted" }, active + " active groups · " + summary.open + " open · " + summary.waiting + " waiting · " + summary.blocked + " blocked"),
      ...(cards.length ? cards : [el("p", { class: "muted" }, "No actions yet. Add a project and its first action.")]));
  }
  panel.textContent = "Loading projects…";
  try { await refresh(); } catch (err) { fill(panel, el("h2", {}, "Projects"), el("p", { class: "hint" }, err.message), button("Retry", () => renderProjects({ rpc }))); }
}
