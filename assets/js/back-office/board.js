// RRM Back Office board (back-office.html): Kanban, one-tap daily confirmations, monthly report, account links.
// AI-Agent: Claude (claude-opus-5-5) · Session: RRM Back Office — Build back office Kanban and confirmations (2026-12-12)
// Every read and write goes through the rrm_bo_* database functions, which check the signed-in
// account server-side. Nothing here is a security boundary.
import { supabase } from "../supabase-client.js";
import { renderRecords } from "./records.js?v=2";
import { renderBilling } from "./billing.js?v=4";

const TZ = "America/New_York";
const $ = (id) => document.getElementById(id);
const state = { me: null, board: null, filters: { person: "", entity: "", category: "", q: "" } };
const LANES = [
  ["attention", "Needs attention"],
  ["review", "Today"],
  ["scheduled", "Scheduled"],
  ["completed", "Confirmed"],
  ["inactive", "Not done / cancelled"],
];
const COLOR_WORD = { red: "Critical", orange: "Attention", yellow: "Today", blue: "Scheduled", green: "Confirmed", gray: "Inactive" };

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return e;
}
const fill = (node, ...kids) => node.replaceChildren(...kids.filter((x) => x != null && x !== false));
function notice(msg, kind = "") {
  const n = $("notice");
  n.textContent = msg || "";
  n.className = "notice" + (msg ? " visible " + kind : "");
  if (msg) n.scrollIntoView({ block: "nearest" });
}
async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || "Request failed");
  return data;
}
const personName = (code) => (state.board?.people || []).find((p) => p.code === code)?.name || code || "Unassigned";
const mins = (m) => (m == null ? "—" : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + " min" : ""}`.trim() : `${m} min`);

// ---- Eastern-time helpers -------------------------------------------------
function etParts(date) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
// Convert an Eastern wall-clock date + time to an ISO instant.
function etToISO(dateStr, timeStr) {
  const [y, mo, d] = dateStr.split("-").map(Number);
  const [h, mi] = timeStr.split(":").map(Number);
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const p = etParts(new Date(guess));
    const [py, pm, pd] = p.date.split("-").map(Number);
    const [ph, pmi] = p.time.split(":").map(Number);
    const diff = Date.UTC(py, pm - 1, pd, ph, pmi) - Date.UTC(y, mo - 1, d, h, mi);
    guess -= diff;
  }
  return new Date(guess).toISOString();
}
function fmtDate(d) {
  if (!d) return "No date";
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day, 12)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

// ---- Tabs -------------------------------------------------------------------
function showTab(name) {
  for (const t of ["today", "board", "reports", "records", "billing", "photos", "settings"]) {
    const tab = $("tab-" + t), panel = $("panel-" + t);
    const on = t === name;
    tab.setAttribute("aria-selected", on ? "true" : "false");
    tab.tabIndex = on ? 0 : -1;
    panel.classList.toggle("hidden", !on);
  }
  if (name === "reports" && !$("panel-reports").dataset.ready) renderReportShell();
  if (name === "settings") renderSettings();
  if (name === "records") renderRecords({ el, fill, notice, openDialog, closeDialog });
  document.body.classList.toggle("print-billing", name === "billing");
  if (name === "billing") renderBilling({ el, fill, notice, openDialog, closeDialog });
  if (name === "photos") import("./site-photos-admin.js?v=1").then((m) => m.renderSitePhotos({ el, fill, notice, openDialog, closeDialog })).catch((e) => notice(e.message, "error"));
}

// ---- Data -------------------------------------------------------------------
async function loadBoard() {
  state.board = await rpc("rrm_bo_board", {});
  renderToday();
  renderBoard();
}

function cardMeta(c) {
  const bits = [];
  if (c.due_date) bits.push((c.card_kind === "rotation" ? "Deadline " : "") + fmtDate(c.due_date));
  if (c.assigned_person) bits.push(personName(c.assigned_person));
  if (c.planned_minutes) bits.push("Planned " + mins(c.planned_minutes));
  if (c.actual_minutes) bits.push("Confirmed " + mins(c.actual_minutes));
  if (c.entity_code) bits.push(c.entity_code);
  return bits.join(" · ");
}
function statusTag(c) {
  return el("span", { class: "tag c-" + c.color }, `${COLOR_WORD[c.color] || c.color}: ${c.status}`);
}
function filtered(cards) {
  const f = state.filters;
  return cards.filter((c) =>
    (!f.person || c.assigned_person === f.person || c.actual_person === f.person) &&
    (!f.entity || (f.entity === "none" ? !c.entity_code : c.entity_code === f.entity)) &&
    (!f.category || c.category === f.category) &&
    (!f.q || (c.title + " " + (c.notes || "")).toLowerCase().includes(f.q.toLowerCase())));
}

// ---- Today ------------------------------------------------------------------
function renderToday() {
  const p = $("panel-today");
  const today = state.board.today;
  const open = state.board.cards.filter((c) => c.card_kind === "task" && ["scheduled", "exception"].includes(c.status) && c.due_date <= today);
  const alerts = state.board.cards.filter((c) => c.card_kind !== "task" && c.lane === "attention");
  const done = state.board.cards.filter((c) => c.card_kind === "task" && c.status === "completed" && c.due_date === today);
  $("count-today").textContent = open.length ? `(${open.length})` : "";
  fill(p,
    el("h2", {}, "Today, " + fmtDate(today)),
    el("p", { class: "muted" }, state.me.can_confirm
      ? "Tap Confirm on each thing that really happened. You will see the times before anything is saved."
      : "You can view the board. Only the owner and Amber can confirm labor."),
    open.length ? el("div", { class: "today-list" }, open.map((c) => el("div", { class: "today-row c-" + c.color },
      el("div", {}, el("div", { class: "t" }, c.title), el("div", { class: "m" }, cardMeta(c)), statusTag(c)),
      el("div", { class: "actions" },
        state.me.can_confirm && el("button", { class: "btn primary", type: "button", onclick: () => openTask(c.task_id) }, "Confirm"),
        el("button", { class: "btn", type: "button", onclick: () => openTask(c.task_id) }, "Details"))))) :
      el("p", { class: "hint" }, "Nothing is waiting for confirmation today."),
    alerts.length ? el("div", {}, el("h3", {}, "Also needs attention"), el("div", { class: "today-list" }, alerts.map((c) =>
      el("button", { class: "card c-" + c.color, type: "button", onclick: () => openCard(c) }, el("div", { class: "t" }, c.title), el("div", { class: "m" }, c.notes || cardMeta(c)), statusTag(c))))) : null,
    done.length ? el("div", {}, el("h3", {}, `Confirmed today (${done.length})`), el("div", { class: "today-list" }, done.map((c) =>
      el("button", { class: "card c-green", type: "button", onclick: () => openTask(c.task_id) }, el("div", { class: "t" }, c.title), el("div", { class: "m" }, cardMeta(c)))))) : null,
  );
}

// ---- Board ------------------------------------------------------------------
function renderBoard() {
  const p = $("panel-board");
  const cards = state.board.cards;
  const cats = [...new Set(cards.map((c) => c.category).filter(Boolean))].sort();
  const sel = (key, label, opts) => el("label", { class: "field" }, label,
    el("select", { onchange: (e) => { state.filters[key] = e.target.value; drawLanes(); } },
      opts.map(([v, t]) => { const o = el("option", { value: v }, t); if (state.filters[key] === v) o.selected = true; return o; })));
  const filters = el("div", { class: "filters" },
    sel("person", "Person", [["", "Everyone"], ...state.board.people.map((x) => [x.code, x.name])]),
    sel("entity", "Organization", [["", "All"], ["none", "Not yet attributed"], ...state.board.entities.map((x) => [x.code, x.code + " — " + x.name])]),
    sel("category", "Category", [["", "All"], ...cats.map((c) => [c, c])]),
    el("label", { class: "field" }, "Search", el("input", { type: "search", value: state.filters.q, oninput: (e) => { state.filters.q = e.target.value; drawLanes(); } })),
    el("button", { class: "btn", type: "button", onclick: () => loadBoard().catch((e) => notice(e.message, "error")) }, "Refresh"));
  const lanes = el("div", { class: "board", id: "lanes" });
  p.replaceChildren(el("h2", {}, "Board"),
    el("p", { class: "muted" }, "Showing two weeks back and two weeks ahead, plus anything still open. Colour and a written label both show status."),
    filters, lanes);
  drawLanes();
}
function drawLanes() {
  const box = $("lanes");
  if (!box) return;
  const cards = filtered(state.board.cards);
  box.replaceChildren(...LANES.map(([key, label]) => {
    const list = cards.filter((c) => c.lane === key);
    return el("section", { class: "lane", "aria-label": `${label}, ${list.length} cards` },
      el("h3", {}, el("span", {}, label), el("span", {}, String(list.length))),
      el("div", { class: "cards" }, list.map((c) =>
        el("button", { class: "card c-" + c.color, type: "button", onclick: () => openCard(c) },
          el("div", { class: "t" }, c.title), el("div", { class: "m" }, cardMeta(c)), statusTag(c)))));
  }));
}

// ---- Dialogs ----------------------------------------------------------------
function openDialog(...content) {
  const d = $("dialog");
  fill($("dialog-body"), ...content);
  if (!d.open) d.showModal();
}
function closeDialog() { $("dialog").close(); }

function openCard(c) {
  if (c.card_kind === "task") return openTask(c.task_id);
  if (c.card_kind === "care_review") return openCareReview(c);
  // Owner reminders (2026-12-19): Done clears the card; it stays in the audit history.
  const reminderId = c.card_kind === "reminder" ? Number(String(c.card_id).split(":")[1]) : null;
  const markDone = async () => {
    try { await rpc("rrm_bo_reminder_done", { p_id: reminderId }); closeDialog(); notice("Reminder done.", "success"); await loadBoard(); }
    catch (e) { notice(e.message, "error"); }
  };
  openDialog(el("h2", { id: "dialog-title" }, c.title), statusTag(c),
    el("p", {}, c.notes || ""), c.due_date ? el("p", { class: "muted" }, "Date: " + fmtDate(c.due_date)) : null,
    el("div", { class: "row-actions" },
      reminderId && state.me.is_owner ? el("button", { class: "btn primary", type: "button", onclick: markDone }, "Done") : null,
      c.card_kind === "records" && state.me.is_owner ? el("button", { class: "btn primary", type: "button", onclick: () => { closeDialog(); showTab("records"); } }, "Open Records") : null,
      el("button", { class: "btn", type: "button", onclick: closeDialog }, "Close")));
}

async function openTask(taskId) {
  notice("");
  let data;
  try { data = await rpc("rrm_bo_task", { p_task_id: taskId }); } catch (e) { return notice(e.message, "error"); }
  const t = data.task, entries = data.entries || [];
  const today = state.board.today;
  const canAdd = state.me.can_confirm && ["scheduled", "exception", "completed"].includes(t.status) && t.work_date <= today;
  const entryTable = entries.length ? el("div", { class: "table-wrap" }, el("table", {},
    el("thead", {}, el("tr", {}, ["Person", "Start", "End", "Time", "Status", "Recorded by", ""].map((h) => el("th", {}, h)))),
    el("tbody", {}, entries.map((e) => el("tr", {},
      el("td", {}, personName(e.person_code)),
      el("td", {}, new Date(e.started_at).toLocaleString("en-US", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" })),
      el("td", {}, new Date(e.ended_at).toLocaleTimeString("en-US", { timeZone: TZ, timeStyle: "short" })),
      el("td", {}, mins(e.minutes)),
      el("td", {}, e.status === "voided" ? `Voided: ${e.void_reason}` : "Confirmed"),
      el("td", {}, `${personName(e.confirmed_by_person)}, ${new Date(e.recorded_at).toLocaleString("en-US", { timeZone: TZ, dateStyle: "short", timeStyle: "short" })}`),
      el("td", {}, state.me.can_confirm && e.status === "confirmed" ? el("button", { class: "btn small danger", type: "button", onclick: () => voidEntry(e.id, taskId) }, "Void") : "")))))) : null;

  openDialog(
    el("h2", { id: "dialog-title" }, t.title),
    el("p", { class: "muted" }, `Scheduled ${fmtDate(t.work_date)} · ${t.category || "uncategorized"} · Planned ${mins(t.planned_minutes)} · Status: ${t.status.replace("_", " ")}`),
    t.notes ? el("p", { class: "hint" }, t.notes) : null,
    entries.length ? el("h3", {}, "Recorded time") : null, entryTable,
    canAdd ? confirmForm(t, entries.length > 0) : null,
    !canAdd && t.work_date > today ? el("p", { class: "hint" }, "This is a future task. It can be confirmed on or after its date.") : null,
    el("div", { class: "row-actions" },
      state.me.can_confirm && ["scheduled", "exception"].includes(t.status) ? el("button", { class: "btn", type: "button", onclick: () => notDoneForm(t) }, "It did not happen") : null,
      el("button", { class: "btn", type: "button", onclick: closeDialog }, "Close")));
}

function confirmForm(t, adding) {
  const today = state.board.today;
  const now = new Date();
  const rounded = new Date(Math.floor(now.getTime() / (5 * 60000)) * 5 * 60000);
  const workDate = t.work_date < today ? t.work_date : today;
  const planned = t.planned_minutes || 60;
  const endET = t.work_date < today ? { date: workDate, time: "" } : etParts(rounded);
  const startET = endET.time ? etParts(new Date(rounded.getTime() - planned * 60000)) : { date: workDate, time: "" };
  const rows = el("div", {});
  const prefill = { start: startET.time, end: endET.time };
  function addRow(person, start, end) {
    const r = el("div", { class: "contrib" },
      el("label", { class: "field" }, "Who did it", el("select", { name: "person" }, state.board.people.map((p) => { const o = el("option", { value: p.code }, p.name); if (p.code === person) o.selected = true; return o; }))),
      el("label", { class: "field" }, "Date", el("input", { type: "date", name: "date", value: workDate, max: today, required: true })),
      el("label", { class: "field" }, "Start", el("input", { type: "time", name: "start", value: start || "", required: true })),
      el("label", { class: "field" }, "End", el("input", { type: "time", name: "end", value: end || "", required: true })),
      el("button", { class: "btn small", type: "button", onclick: () => { if (rows.children.length > 1) r.remove(); } }, "Remove"));
    rows.append(r);
  }
  addRow(state.me.person_code, prefill.start, prefill.end);
  const entity = el("select", { name: "entity" }, el("option", { value: "" }, t.entity_code ? `Keep ${t.entity_code}` : "Not attributed yet"),
    state.board.entities.map((e) => el("option", { value: e.code }, `${e.code} — ${e.name}`)));
  const notes = el("textarea", { name: "notes", maxlength: "500", placeholder: "Optional: anything worth remembering" });
  const submit = el("button", { class: "btn primary", type: "submit" }, adding ? "Add this time" : "Confirm it happened");
  const form = el("form", {},
    el("h3", {}, adding ? "Add another person's time" : "Confirm what really happened"),
    prefill.start ? el("p", { class: "hint" }, `The times below start from the planned length (${mins(planned)}) ending now. Change them to what really happened before you confirm.`)
      : el("p", { class: "hint" }, "Enter the real start and end times. Nothing is filled in from the plan."),
    rows,
    el("button", { class: "btn small", type: "button", onclick: () => addRow("", "", "") }, "+ Add another person"),
    el("div", { class: "filters", style: "margin-top:12px" }, el("label", { class: "field" }, "Organization", entity), el("label", { class: "field", style: "flex:1" }, "Notes", notes)),
    el("div", { class: "row-actions" }, submit));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const entries = [];
    for (const r of rows.children) {
      const g = (n) => r.querySelector(`[name="${n}"]`).value;
      if (!g("start") || !g("end")) return notice("Every person needs a start and an end time.", "error");
      let endDate = g("date");
      if (g("end") <= g("start")) return notice("An end time must be after its start time (split overnight work into two entries).", "error");
      entries.push({
        person_code: g("person"),
        started_at: etToISO(g("date"), g("start")),
        ended_at: etToISO(endDate, g("end")),
        prefilled_unchanged: r === rows.children[0] && g("start") === prefill.start && g("end") === prefill.end && !!prefill.start,
      });
    }
    submit.disabled = true;
    try {
      await rpc("rrm_bo_confirm_task", { p_task_id: t.id, p_entries: entries, p_entity_code: entity.value || null, p_notes: notes.value || null });
      closeDialog();
      notice(`Saved: ${t.title}.`, "success");
      await loadBoard();
    } catch (e) {
      notice(e.message, "error");
      submit.disabled = false;
    }
  });
  return form;
}

function notDoneForm(t) {
  const reason = el("textarea", { required: true, maxlength: "300", placeholder: "For example: weather, animal moved yesterday, nobody available" });
  const form = el("form", {}, el("h2", { id: "dialog-title" }, `${t.title}: did not happen`),
    el("label", { class: "field" }, "Why (required)", reason),
    el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "submit" }, "Record as not done"),
      el("button", { class: "btn", type: "button", onclick: () => openTask(t.id) }, "Back")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try { await rpc("rrm_bo_mark_not_done", { p_task_id: t.id, p_reason: reason.value }); closeDialog(); notice("Recorded as not done.", "success"); await loadBoard(); }
    catch (e) { notice(e.message, "error"); }
  });
  openDialog(form);
}

function voidEntry(entryId, taskId) {
  const reason = el("textarea", { required: true, maxlength: "300", placeholder: "For example: wrong person, wrong time" });
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Void this time entry"),
    el("p", { class: "muted" }, "The entry stays in the history marked as voided, with your reason. You can then add the correct time."),
    el("label", { class: "field" }, "Reason (required)", reason),
    el("div", { class: "row-actions" }, el("button", { class: "btn danger", type: "submit" }, "Void entry"),
      el("button", { class: "btn", type: "button", onclick: () => openTask(taskId) }, "Back")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try { await rpc("rrm_bo_void_entry", { p_entry_id: entryId, p_reason: reason.value }); await loadBoard(); openTask(taskId); notice("Entry voided.", "success"); }
    catch (e) { notice(e.message, "error"); }
  });
  openDialog(form);
}

function openCareReview(c) {
  const next = el("input", { type: "date", min: state.board.today });
  const end = el("input", { type: "date", max: state.board.today });
  const reason = el("textarea", { maxlength: "300" });
  const form = el("form", {}, el("h2", { id: "dialog-title" }, c.title), el("p", {}, c.notes),
    el("p", { class: "hint" }, "Choose one: set the next review date if the care continues, or record the real date it ended."),
    el("div", { class: "filters" }, el("label", { class: "field" }, "Next review date", next), el("label", { class: "field" }, "Ended on", end)),
    el("label", { class: "field" }, "Reason (needed if it ended)", reason),
    state.me.can_confirm ? el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "submit" }, "Save review"),
      el("button", { class: "btn", type: "button", onclick: closeDialog }, "Close")) : el("button", { class: "btn", type: "button", onclick: closeDialog }, "Close"));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      await rpc("rrm_bo_review_temporary_care", { p_template_id: c.template_id, p_next_review: next.value || null, p_end_date: end.value || null, p_reason: reason.value || null });
      closeDialog(); notice("Review saved.", "success"); await loadBoard();
    } catch (e) { notice(e.message, "error"); }
  });
  openDialog(form);
}

// ---- Monthly report ---------------------------------------------------------
function renderReportShell() {
  const p = $("panel-reports");
  p.dataset.ready = "1";
  const month = el("input", { type: "month", value: state.board.today.slice(0, 7) });
  const out = el("div", { id: "report-out" });
  p.replaceChildren(el("h2", {}, "Monthly report"),
    el("p", { class: "muted" }, "Only confirmed start and end times count as labor. Planned minutes are shown separately and are never added to actual hours."),
    el("div", { class: "filters" }, el("label", { class: "field" }, "Month", month),
      el("button", { class: "btn primary", type: "button", onclick: () => loadReport(month.value) }, "Show report")), out);
  loadReport(month.value);
}
let lastReport = null;
async function loadReport(ym) {
  const out = $("report-out");
  out.textContent = "Loading…";
  try { lastReport = await rpc("rrm_bo_monthly_report", { p_month: ym + "-01" }); }
  catch (e) { out.textContent = ""; return notice(e.message, "error"); }
  const r = lastReport, t = r.tasks || {};
  const totalMin = r.summary.reduce((s, x) => s + Number(x.confirmed_minutes || 0), 0);
  const audit = r.audit || {};
  fill(out,
    el("div", {},
      el("span", { class: "stat" }, el("b", {}, (totalMin / 60).toFixed(1)), "confirmed hours"),
      el("span", { class: "stat" }, el("b", {}, String(t.completed ?? 0)), "tasks confirmed"),
      el("span", { class: "stat" }, el("b", {}, String(t.not_done ?? 0)), "recorded not done"),
      el("span", { class: "stat" }, el("b", {}, String(t.open ?? 0)), "still open"),
      el("span", { class: "stat" }, el("b", {}, ((t.planned_minutes_all_tasks || 0) / 60).toFixed(1)), "planned hours (plan only)")),
    t.unattributed_completed ? el("p", { class: "hint" }, `${t.unattributed_completed} confirmed task(s) have no organization (FFN or RRM) yet. Attribute them before using this report for a grant.`) : null,
    el("p", { class: audit.broken || audit.anchor_ok === false ? "hint" : "muted" }, audit.broken || audit.anchor_ok === false
      ? `Audit history check FAILED: ${audit.broken ? `${audit.broken} record(s) do not match, starting at #${audit.first_broken_seq}` : `records after the daily checkpoint #${audit.anchor_seq} are missing or changed`}. Do not rely on this month's records until this is explained.`
      : `Audit history check passed: ${audit.total} records, unbroken chain. Fingerprint ${String(audit.last_hash || "").slice(0, 16)}…`),
    el("h3", {}, "By organization, person and category"),
    el("div", { class: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, ["Organization", "Person", "Category", "Tasks", "Confirmed time"].map((h) => el("th", {}, h)))),
      el("tbody", {}, r.summary.length ? r.summary.map((x) => el("tr", {}, el("td", {}, x.entity_code || "Not attributed"), el("td", {}, personName(x.actual_person)),
        el("td", {}, x.category || ""), el("td", {}, String(x.completed_tasks)), el("td", {}, mins(Number(x.confirmed_minutes))))) :
        el("tr", {}, el("td", { colspan: "5" }, "No confirmed labor this month."))))),
    el("h3", {}, "Every time entry"),
    el("div", { class: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, ["Task", "Person", "Start (ET)", "End (ET)", "Time", "Org", "Confirmed by", "Recorded (ET)", "Flags"].map((h) => el("th", {}, h)))),
      el("tbody", {}, r.entries.map((e) => el("tr", {}, el("td", {}, e.task), el("td", {}, personName(e.person)), el("td", {}, e.started_et), el("td", {}, e.ended_et),
        el("td", {}, mins(e.minutes)), el("td", {}, e.entity || "—"), el("td", {}, personName(e.confirmed_by)), el("td", {}, e.recorded_et),
        el("td", {}, [e.status === "voided" ? "VOIDED: " + e.void_reason : "", e.recorded_late ? "recorded late" : "", e.times_prefilled_unchanged ? "plan times kept" : ""].filter(Boolean).join("; "))))))),
    el("div", { class: "row-actions no-print" },
      el("button", { class: "btn", type: "button", onclick: () => downloadCSV("summary") }, "Download summary (CSV)"),
      el("button", { class: "btn", type: "button", onclick: () => downloadCSV("entries") }, "Download all entries (CSV)"),
      el("button", { class: "btn", type: "button", onclick: () => window.print() }, "Print")));
}
function downloadCSV(kind) {
  if (!lastReport) return;
  const rows = kind === "summary"
    ? [["month", "organization", "person", "category", "tasks", "confirmed_minutes"], ...lastReport.summary.map((x) => [lastReport.month, x.entity_code || "", x.actual_person, x.category || "", x.completed_tasks, x.confirmed_minutes])]
    : [["entry_id", "task_id", "task", "category", "organization", "scheduled_date", "person", "start_et", "end_et", "minutes", "status", "confirmed_by", "recorded_et", "recorded_late", "plan_times_kept", "void_reason"],
       ...lastReport.entries.map((e) => [e.entry_id, e.task_id, e.task, e.category, e.entity || "", e.scheduled_date, e.person, e.started_et, e.ended_et, e.minutes, e.status, e.confirmed_by, e.recorded_et, e.recorded_late, e.times_prefilled_unchanged, e.void_reason || ""])];
  const csv = rows.map((r) => r.map((v) => {
    let s = String(v ?? "");
    if (/^[=+\-@]/.test(s)) s = "'" + s; // keep spreadsheet formulas from running
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(",")).join("\n");
  const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: `rrm-labor-${kind}-${lastReport.month.slice(0, 7)}.csv` });
  document.body.append(a); a.click(); a.remove();
}

// ---- Settings (owner only) --------------------------------------------------
async function renderSettings() {
  const p = $("panel-settings");
  p.textContent = "Loading…";
  let accounts;
  try { accounts = await rpc("rrm_bo_accounts"); } catch (e) { p.textContent = ""; return notice(e.message, "error"); }
  const person = el("select", {}, state.board.people.map((x) => el("option", { value: x.code }, x.name)));
  const email = el("input", { type: "email", required: true, placeholder: "their sign-in email" });
  const form = el("form", {}, el("h3", {}, "Link a person to their sign-in"),
    el("p", { class: "muted" }, "The person must first create an account on the My Account page. Linking lets them open this board and confirm labor."),
    el("div", { class: "filters" }, el("label", { class: "field" }, "Person", person), el("label", { class: "field" }, "Email", email),
      el("button", { class: "btn primary", type: "submit" }, "Link")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try { await rpc("rrm_bo_link_account", { p_person_code: person.value, p_email: email.value }); notice("Linked.", "success"); renderSettings(); }
    catch (e) { notice(e.message, "error"); }
  });
  p.replaceChildren(el("h2", {}, "Settings"), el("h3", {}, "Who can confirm"),
    el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, ["Person", "Linked sign-in", "Can confirm", "Linked on"].map((h) => el("th", {}, h)))),
      el("tbody", {}, accounts.map((a) => el("tr", {}, el("td", {}, a.name), el("td", {}, a.email || "Not linked yet"), el("td", {}, a.linked ? (a.can_confirm ? "Yes" : "No") : "—"),
        el("td", {}, a.linked_at ? new Date(a.linked_at).toLocaleDateString("en-US", { timeZone: TZ }) : "—")))))), form);
}

// ---- Start ------------------------------------------------------------------
async function start() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) { location.replace("account.html?returnTo=" + encodeURIComponent("back-office.html")); return; }
  state.me = await rpc("rrm_bo_me");
  if (!state.me?.person_code) {
    $("loading").replaceChildren(el("strong", {}, "This account is not linked to the back office."),
      el("p", { class: "muted" }, "Ask the owner to link your sign-in in the back office Settings."));
    return;
  }
  await loadBoard();
  $("whoami").textContent = `Signed in as ${state.me.name}${state.me.can_confirm ? " · can confirm labor" : " · view only"}${state.me.is_owner ? " · owner" : ""}`;
  if (state.me.is_owner) { $("tab-settings").classList.remove("hidden"); $("tab-records").classList.remove("hidden"); $("tab-billing").classList.remove("hidden"); $("tab-photos").classList.remove("hidden"); }
  for (const t of ["today", "board", "reports", "records", "billing", "photos", "settings"]) $("tab-" + t).addEventListener("click", () => showTab(t));
  $("loading").classList.add("hidden");
  $("content").classList.remove("hidden");
}
start().catch((e) => { $("loading").classList.add("hidden"); notice(e.message || String(e), "error"); });
