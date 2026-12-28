// RRM Back Office board (back-office.html): Kanban, one-tap daily confirmations, monthly report, account links.
// AI-Agent: Claude (claude-opus-5-5) · Session: RRM Back Office — Build back office Kanban and confirmations (2026-12-12)
// AI-Agent: Claude (claude-opus-5-6) · Session: Back office select all, normal days and extra time (2026-12-24)
// Every read and write goes through the rrm_bo_* database functions, which check the signed-in
// account server-side. Nothing here is a security boundary.
import { supabase } from "../supabase-client.js";
import { el, fill, notice, openDialog, closeDialog, group, groupBy, sentence, calendar } from "./ui.js?v=1";
import { renderRecords } from "./records.js?v=3";
import { renderBilling } from "./billing.js?v=6";
import { renderProjects } from "./projects.js?v=1";

const TZ = "America/New_York";
const $ = (id) => document.getElementById(id);
const state = { me: null, board: null, filters: { person: "", entity: "", category: "", q: "" }, picked: new Set(), pick: { title: "", day: "" } };
const LANES = [
  ["attention", "Needs attention"],
  ["review", "Today"],
  ["scheduled", "Scheduled"],
  ["completed", "Done"],
  ["inactive", "Not done / cancelled"],
];
const COLOR_WORD = { red: "Critical", orange: "Attention", yellow: "Today", blue: "Scheduled", green: "Hours recorded", gray: "Inactive" };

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
  for (const t of ["today", "board", "projects", "reports", "records", "billing", "photos", "settings"]) {
    const tab = $("tab-" + t), panel = $("panel-" + t);
    const on = t === name;
    tab.setAttribute("aria-selected", on ? "true" : "false");
    tab.tabIndex = on ? 0 : -1;
    panel.classList.toggle("hidden", !on);
  }
  if (name === "reports" && !$("panel-reports").dataset.ready) renderReportShell();
  if (name === "projects" && state.me.is_owner) renderProjects({ rpc });
  if (name === "settings") renderSettings();
  if (name === "records") renderRecords({ el, fill, notice, openDialog, closeDialog, group, groupBy });
  document.body.classList.toggle("print-billing", name === "billing");
  if (name === "billing") renderBilling({ el, fill, notice, openDialog, closeDialog, group, groupBy });
  if (name === "photos") import("./site-photos-admin.js?v=2").then((m) => m.renderSitePhotos({ el, fill, notice, openDialog, closeDialog, group, groupBy })).catch((e) => notice(e.message, "error"));
}

// ---- Data -------------------------------------------------------------------
async function loadBoard() {
  state.board = await rpc("rrm_bo_board", {});
  renderToday();
  renderBoard();
}

const FLAGS = { escalated: ["red", "Escalated"], problem: ["orange", "Problem"], attention: ["yellow", "Needs attention"] };
const flagOf = (c) => (c.task_id ? state.board.flags[c.task_id] : null);
const colorOf = (c) => (flagOf(c) ? FLAGS[flagOf(c).flag][0] : c.color);
const laneOf = (c) => (flagOf(c) ? "attention" : c.lane);
function cardMeta(c) {
  const bits = [];
  if (c.actual_date && c.status === "normal operations") bits.push("Moved " + fmtDate(c.actual_date));
  else if (c.due_date) bits.push((c.card_kind === "rotation" ? "Due " : "") + fmtDate(c.due_date));
  if (c.assigned_person) bits.push(personName(c.assigned_person));
  if (c.actual_minutes) bits.push(mins(c.actual_minutes));
  if (c.entity_code) bits.push(c.entity_code);
  return bits.join(" · ");
}
function statusTag(c) {
  const f = flagOf(c);
  if (f) return el("span", { class: "tag c-" + FLAGS[f.flag][0] }, FLAGS[f.flag][1] + (f.note ? ": " + f.note : ""));
  if (c.status === "normal operations") return el("span", { class: "tag c-green" }, "Done");
  return el("span", { class: "tag c-" + c.color }, c.color === "red" ? "Overdue" : c.color === "orange" && c.card_kind === "task" && c.due_date < state.board.today ? "Late" : COLOR_WORD[c.color] || sentence(c.status));
}

// ---- One-tap actions. Each saves at once and offers Undo. ------------------------
async function act(work, message, undo) {
  try {
    const v = await work();
    if ($("dialog").open) closeDialog();
    await loadBoard();
    notice(message, "success", undo ? { label: "Undo", run: () => act(() => undo(v), "Undone.") } : null);
  } catch (e) { if ($("dialog").open) closeDialog(); notice(e.message, "error"); }
}
const reminderIdOf = (c) => Number(String(c.card_id).split(":")[1]);
const plusDays = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const isOpenTask = (c) => c.card_kind === "task" && ["scheduled", "exception"].includes(c.status);
function doneAction(c) {
  const today = state.board.today;
  if (!state.me.can_confirm) return null;
  if (isOpenTask(c)) return ["Done", () => act(() => rpc("rrm_bo_done", { p_task_id: c.task_id }), `Done: ${c.title}.`, () => rpc("rrm_bo_undo", { p_task_id: c.task_id }))];
  if (c.card_kind === "rotation") return ["Done", () => act(() => rpc("rrm_bo_rotation_log", { p_template_id: c.template_id, p_date: today, p_done: true }), `Done: ${c.title}.`, (id) => rpc("rrm_bo_undo", { p_task_id: id }))];
  if (c.card_kind === "reminder" && state.me.is_owner) return ["Done", () => act(() => rpc("rrm_bo_reminder_done", { p_id: reminderIdOf(c) }), `Done: ${c.title}.`)];
  if (c.card_kind === "care_review") return ["Still needed", () => act(() => rpc("rrm_bo_review_temporary_care", { p_template_id: c.template_id, p_next_review: plusDays(today, 7), p_end_date: null, p_reason: null }), `Reviewed. Next review ${fmtDate(plusDays(today, 7))}.`)];
  if (c.card_kind === "records" && state.me.is_owner) return ["Open Records", () => { if ($("dialog").open) closeDialog(); showTab("records"); }];
  return null;
}
const setFlag = (c, f, note) => { const old = flagOf(c); return act(() => rpc("rrm_bo_flag", { p_task_id: c.task_id, p_flag: f, p_note: note || null }), f ? `${FLAGS[f][1]}: ${c.title}.` : `Flag cleared: ${c.title}.`, () => rpc("rrm_bo_flag", { p_task_id: c.task_id, p_flag: old?.flag || null, p_note: old?.note || null })); };
function flagChoices(c, note) {
  const now = flagOf(c)?.flag;
  return [["attention", "Needs attention"], ["problem", "Problem"], ["escalated", "Escalate"]].filter(([f]) => f !== now)
    .map(([f, t]) => el("button", { class: "btn small flag-" + f, type: "button", onclick: () => setFlag(c, f, note?.value) }, t))
    .concat(now ? [el("button", { class: "btn small", type: "button", onclick: () => setFlag(c, null) }, "Clear flag")] : []);
}
// The one card used on Today and Board: tap the text to open it, Done to finish it, Flag to say something is wrong.
function taskCard(c) {
  const done = doneAction(c), canFlag = c.card_kind === "task" && state.me.can_confirm && (isOpenTask(c) || flagOf(c));
  const more = el("div", { class: "flag-row hidden" });
  const flagBtn = canFlag && el("button", { class: "btn small", type: "button", "aria-expanded": "false", "aria-label": "Flag " + c.title, onclick: () => {
    const show = more.classList.contains("hidden");
    if (show) fill(more, ...flagChoices(c));
    more.classList.toggle("hidden", !show); flagBtn.setAttribute("aria-expanded", String(show));
  } }, "Flag");
  return el("div", { class: "card c-" + colorOf(c) },
    el("button", { class: "card-open", type: "button", onclick: () => openCard(c) }, el("span", { class: "t" }, c.title), el("span", { class: "m" }, cardMeta(c)), statusTag(c)),
    done || canFlag ? el("div", { class: "card-actions" }, done && el("button", { class: "btn small primary", type: "button", "aria-label": `${done[0]}: ${c.title}`, onclick: (e) => { e.currentTarget.disabled = true; done[1](); } }, done[0]), flagBtn) : null, more);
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
// Owner decision 2026-12-24: a normal day needs no sign-off. Daily chores close overnight as
// "normal operations" (no labor hours). People record only what was different.
const isRoutine = (t) => (state.board.routine_templates || []).includes(t.template_id);
const isRotation = (t) => t.template_id != null && !isRoutine(t);
const isOpen = (c) => c.card_kind === "task" && ["scheduled", "exception"].includes(c.status) && c.due_date <= state.board.today;
function clock(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`;
}
// Outside build mode, labor hours can only be recorded for the last 7 days (database rule).
const tooOldForHours = (d) => !state.board.mode.build_mode && (Date.parse(state.board.today) - Date.parse(d)) / 86400000 > 7;

const hoursText = (a) => (a.all_day ? "24 hours, 7 days" : `${clock(a.opens)} to ${clock(a.closes)}, 7 days`);
function serviceStrip() {
  const now = etParts(new Date()).time;
  return el("div", { class: "services" }, state.board.areas.map((a) => {
    const on = a.all_day || (now >= a.opens && now < a.closes);
    return el("div", { class: "service" }, el("strong", {}, a.name), el("div", { class: "muted small" }, hoursText(a)),
      el("div", { class: "small " + (on ? "on" : "off") }, a.auto_log ? "Logged automatically" : on ? "Within hours now" : "Outside hours now"));
  }));
}
const taskAreas = () => state.board.areas.filter((a) => a.takes_tasks);
const areaName = (code) => state.board.areas.find((a) => a.area === code)?.name || code;
const areaSelect = (code) => el("select", { name: "area" }, taskAreas().map((a) => { const o = el("option", { value: a.area }, `${a.name} (${hoursText(a).replace(", 7 days", "")})`); if (a.area === code) o.selected = true; return o; }));

function renderToday() {
  const p = $("panel-today");
  const today = state.board.today, mode = state.board.mode, can = state.me.can_confirm;
  const open = state.board.cards.filter(isOpen);
  const rotations = open.filter(isRotation);
  const chores = open.filter((c) => !isRotation(c) && !flagOf(c));
  const auto = (c) => mode.auto_close && isRoutine(c) && c.status === "scheduled" && c.due_date >= mode.auto_from;
  const waiting = open.filter((c) => !auto(c));
  const flagged = state.board.cards.filter((c) => flagOf(c) && !rotations.includes(c));
  const alerts = flagged.concat(state.board.cards.filter((c) => c.card_kind !== "task" && c.lane === "attention"));
  const done = state.board.cards.filter((c) => c.card_kind === "task" && ["completed", "normal operations"].includes(c.status) && (c.due_date === today || c.actual_date === today));
  $("count-today").textContent = waiting.length ? `(${waiting.length})` : "";
  state.picked = new Set([...state.picked].filter((id) => chores.some((c) => c.task_id === id)));

  const list = el("div", { id: "pick-list" });
  fill(p,
    el("h2", {}, "Today, " + fmtDate(today)),
    serviceStrip(),
    can ? el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "button", onclick: extraWorkForm }, "+ Log extra work"))
      : el("p", { class: "muted" }, "You can view the board. Only the owner and Amber can confirm labor."),
    rotations.length ? el("div", {}, el("h3", {}, `Rotations due (${rotations.length})`), el("div", { class: "today-list" }, rotations.map(taskCard))) : null,
    alerts.length ? el("div", {}, el("h3", {}, `Needs attention (${alerts.length})`), el("div", { class: "today-list" }, alerts.map(taskCard))) : null,
    list,
    done.length ? group("today-done", "Done today", done.length, false, el("div", { class: "today-list" }, done.map(taskCard))) : null,
  );
  drawChores(list, chores);
}

function drawChores(box, chores) {
  const can = state.me.can_confirm, today = state.board.today, mode = state.board.mode, f = state.pick;
  if (!chores.length) return fill(box, el("p", { class: "muted" }, "No open chores."));
  const titles = [...new Set(chores.map((c) => c.title))].sort();
  const allDays = [...new Set(chores.map((c) => c.due_date))].sort().reverse();
  if (!titles.includes(f.title)) f.title = "";
  if (!allDays.includes(f.day)) f.day = "";
  const shown = chores.filter((c) => (!f.title || c.title === f.title) && (!f.day || c.due_date === f.day));
  // Only what is on screen can stay selected, so a button never acts on hidden tasks.
  state.picked = new Set([...state.picked].filter((id) => shown.some((c) => c.task_id === id)));
  const boxes = [];
  const bar = el("div", { class: "pick-bar hidden", role: "region", "aria-label": "Actions for selected tasks" });
  const picks = () => shown.filter((c) => state.picked.has(c.task_id));
  function group(ids, label, cls) {
    const input = el("input", { type: "checkbox", onchange: () => { ids.forEach((id) => (input.checked ? state.picked.add(id) : state.picked.delete(id))); sync(); } });
    boxes.push(() => { const n = ids.filter((id) => state.picked.has(id)).length; input.checked = n === ids.length; input.indeterminate = n > 0 && n < ids.length; });
    return el("label", { class: "pick " + (cls || "") }, input, el("span", {}, label));
  }
  function sync() {
    boxes.forEach((fn) => fn());
    const n = state.picked.size;
    bar.classList.toggle("hidden", !n);
    if (n) fill(bar, el("strong", { "aria-live": "polite" }, `${n} selected`),
      el("button", { class: "btn primary", type: "button", onclick: () => bulkNormal(picks()) }, "Ran as normal"),
      el("button", { class: "btn", type: "button", onclick: () => bulkTimes(picks()) }, "Enter times"),
      el("button", { class: "btn", type: "button", onclick: () => bulkNotDone(picks()) }, "Did not happen"),
      el("button", { class: "btn", type: "button", onclick: () => { state.picked.clear(); sync(); } }, "Clear"));
  }
  const choose = (key, label, opts) => el("label", { class: "field" }, label, el("select", { onchange: (e) => { f[key] = e.target.value; drawChores(box, chores); } },
    opts.map(([v, t]) => { const o = el("option", { value: v }, t); if (f[key] === v) o.selected = true; return o; })));
  const days = [...new Set(shown.map((c) => c.due_date))].sort().reverse();
  fill(box,
    el("h3", {}, `Daily chores (${shown.length}${shown.length !== chores.length ? " of " + chores.length : ""})`),
    el("div", { class: "filters" },
      choose("title", "Chore", [["", "All chores"], ...titles.map((t) => [t, t])]),
      choose("day", "Day", [["", "All days"], ...allDays.map((d) => [d, d === today ? "Today" : fmtDate(d)])]),
      can && group(shown.map((c) => c.task_id), `Select all ${shown.length}`, "all")),
    days.map((d) => {
      const rows = shown.filter((c) => c.due_date === d);
      const label = `${d === today ? "Today" : fmtDate(d)} (${rows.length})`;
      const auto = mode.auto_close && d >= mode.auto_from && rows.every((c) => c.status === "scheduled");
      return el("section", { class: "day" },
        el("div", { class: "day-head" }, can ? group(rows.map((c) => c.task_id), label) : el("strong", {}, label),
          el("span", { class: "muted small" }, auto ? "Closes by itself overnight" : tooOldForHours(d) ? "Over 7 days old: hours can no longer be recorded" : "Waiting for you")),
        (days.length > 1 ? (x) => group("chores/" + d, "Show chores", rows.length, false, x) : (x) => x)(rows.map((c) => el("div", { class: "chore" },
          can ? group([c.task_id], c.title) : el("span", {}, c.title),
          el("span", { class: "muted small" }, [c.planned_minutes ? "Planned " + mins(c.planned_minutes) : "", c.status === "exception" ? "Needs review" : ""].filter(Boolean).join(" · ")),
          el("button", { class: "btn small", type: "button", "aria-label": "Open " + c.title, onclick: () => openTask(c.task_id) }, "Open")))));
    }).reduce((frag, n) => { frag.append(n); return frag; }, document.createDocumentFragment()),
    can ? bar : null);
  sync();
}

// Shared submit handling: nothing is saved unless the whole request succeeds.
function onSubmit(form, button, work) {
  const err = el("p", { class: "hint form-error hidden", role: "alert" });
  button.closest(".row-actions").before(err);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    err.classList.add("hidden");
    button.disabled = true;
    try {
      const msg = await work();
      closeDialog();
      notice(msg, "success");
      await loadBoard();
    } catch (e) { err.textContent = e.message; err.classList.remove("hidden"); err.scrollIntoView({ block: "nearest" }); }
    button.disabled = false;
  });
}
const NO_REASON = "No reason given";
const plural = (n) => `${n} task${n === 1 ? "" : "s"}`;
function summaryList(cards) {
  const by = new Map();
  cards.forEach((c) => by.set(c.title, (by.get(c.title) || 0) + 1));
  return el("ul", {}, [...by].sort().map(([t, n]) => el("li", {}, n > 1 ? `${t} (${n} days)` : t)));
}
const cancelBtn = () => el("button", { class: "btn", type: "button", onclick: closeDialog }, "Cancel");

function bulkNormal(cards) {
  const go = el("button", { class: "btn primary", type: "submit" }, `Close ${plural(cards.length)} as normal`);
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Ran as normal"),
    el("p", {}, "These were done during normal operations. No labor hours are recorded. If you need the hours counted, use Enter times instead."),
    summaryList(cards), el("div", { class: "row-actions" }, go, cancelBtn()));
  onSubmit(form, go, async () => `Closed ${plural(await rpc("rrm_bo_bulk_normal", { p_task_ids: cards.map((c) => c.task_id) }))} as normal operations.`);
  openDialog(form);
}
function bulkNotDone(cards) {
  const reason = el("textarea", { maxlength: "300", placeholder: "For example: weather, nobody available" });
  const go = el("button", { class: "btn primary", type: "submit" }, `Record ${plural(cards.length)} as not done`);
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Did not happen"), summaryList(cards),
    el("label", { class: "field" }, "Why (optional)", reason), el("div", { class: "row-actions" }, go, cancelBtn()));
  onSubmit(form, go, async () => `Recorded ${plural(await rpc("rrm_bo_bulk_not_done", { p_task_ids: cards.map((c) => c.task_id), p_reason: reason.value.trim() || NO_REASON }))} as not done.`);
  openDialog(form);
}
const personSelect = (code) => el("select", { name: "person" }, state.board.people.map((p) => { const o = el("option", { value: p.code }, p.name); if (p.code === code) o.selected = true; return o; }));
// An end at or before the start means the work ran past midnight.
function endDay(d, start, end) {
  if (end === start) throw new Error("The start and end times are the same.");
  if (end > start) return d;
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day + 1)).toISOString().slice(0, 10);
}
const OVERNIGHT = "If the end time is earlier than the start, it counts as the next morning.";
function readTimes(row, date) {
  const g = (n) => row.querySelector(`[name="${n}"]`).value;
  if (!g("start") || !g("end")) throw new Error("Every line needs a start and an end time.");
  const d = date || g("date");
  return { person_code: g("person"), started_at: etToISO(d, g("start")), ended_at: etToISO(endDay(d, g("start"), g("end")), g("end")), prefilled_unchanged: false };
}
function bulkTimes(cards) {
  const ok = cards.filter((c) => !tooOldForHours(c.due_date)), old = cards.length - ok.length;
  const oldNote = old ? el("p", { class: "hint" }, `${plural(old)} left out: hours cannot be recorded after 7 days. Use Ran as normal or Did not happen for ${old === 1 ? "it" : "them"}.`) : null;
  if (!ok.length) return openDialog(el("h2", { id: "dialog-title" }, "Enter times"), oldNote, el("div", { class: "row-actions" }, el("button", { class: "btn", type: "button", onclick: closeDialog }, "Close")));
  const rows = el("div", { class: "time-rows" }, ok.map((c) => {
    const r = el("div", { class: "contrib time-row" }, el("div", { class: "what" }, el("strong", {}, c.title), el("div", { class: "muted small" }, fmtDate(c.due_date) + (c.planned_minutes ? " · Planned " + mins(c.planned_minutes) : ""))),
      el("label", { class: "field" }, "Who did it", personSelect(state.me.person_code)),
      el("label", { class: "field" }, "Start", el("input", { type: "time", name: "start", required: true })),
      el("label", { class: "field" }, "End", el("input", { type: "time", name: "end", required: true })),
      el("button", { class: "btn small", type: "button", "aria-label": "Leave out " + c.title, onclick: () => { if (rows.children.length > 1) r.remove(); } }, "Leave out"));
    r.card = c;
    return r;
  }));
  const go = el("button", { class: "btn primary", type: "submit" }, "Save times");
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Enter times"),
    el("p", { class: "muted" }, "Enter the real start and end for each one. One person cannot have two tasks at the same time. If any line has a problem, nothing is saved. " + OVERNIGHT),
    oldNote, rows, el("div", { class: "row-actions" }, go, cancelBtn()));
  onSubmit(form, go, async () => {
    const items = [...rows.children].map((r) => ({ task_id: r.card.task_id, entries: [readTimes(r, r.card.due_date)] }));
    return `Saved times for ${plural(await rpc("rrm_bo_bulk_confirm", { p_items: items }))}.`;
  });
  openDialog(form);
}
function extraWorkForm() {
  const today = state.board.today;
  const cats = [...new Set(state.board.cards.filter((c) => c.card_kind === "task").map((c) => c.category).filter(Boolean).concat("extra work"))].sort();
  const area = areaSelect("operations");
  const title = el("input", { type: "text", required: true, maxlength: "200", placeholder: "For example: repaired fence after the storm" });
  const cat = el("select", {}, cats.map((c) => { const o = el("option", { value: c }, c); if (c === "extra work") o.selected = true; return o; }));
  const entity = el("select", {}, el("option", { value: "" }, "Not attributed yet"), state.board.entities.map((e) => el("option", { value: e.code }, `${e.code} — ${e.name}`)));
  const notes = el("textarea", { maxlength: "500" });
  const rows = el("div", {});
  const add = (person) => { const r = el("div", { class: "contrib" }, el("label", { class: "field" }, "Who did it", personSelect(person)),
    el("label", { class: "field" }, "Date", el("input", { type: "date", name: "date", value: today, max: today, required: true })),
    el("label", { class: "field" }, "Start", el("input", { type: "time", name: "start" })),
    el("label", { class: "field" }, "End", el("input", { type: "time", name: "end" })),
    el("button", { class: "btn small", type: "button", onclick: () => { if (rows.children.length > 1) r.remove(); } }, "Remove")); rows.append(r); };
  add(state.me.person_code);
  const go = el("button", { class: "btn primary", type: "submit" }, "Save");
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Log extra work"),
    el("p", { class: "muted" }, "Say what was done. Times are optional: add them only if you want the hours counted. " + OVERNIGHT),
    el("label", { class: "field" }, "Type of work", area), el("div", { style: "height:12px" }),
    el("label", { class: "field" }, "What was done", title), el("div", { style: "height:12px" }), rows,
    el("button", { class: "btn small", type: "button", onclick: () => add("") }, "+ Add another person"),
    el("div", { class: "filters", style: "margin-top:12px" }, el("label", { class: "field" }, "Category", cat), el("label", { class: "field" }, "Organization", entity), el("label", { class: "field", style: "flex:1" }, "Notes", notes)),
    el("div", { class: "row-actions" }, go, cancelBtn()));
  onSubmit(form, go, async () => {
    if ([...rows.children].every((x) => !x.querySelector('[name="start"]').value && !x.querySelector('[name="end"]').value)) {
      await rpc("rrm_bo_log_done", { p_title: title.value, p_category: cat.value, p_date: rows.children[0].querySelector('[name="date"]').value, p_area: area.value, p_entity_code: entity.value || null, p_notes: notes.value || null });
      return `Saved: ${title.value}.`;
    }
    await rpc("rrm_bo_extra_work", { p_title: title.value, p_category: cat.value, p_entries: [...rows.children].map((r) => readTimes(r)), p_entity_code: entity.value || null, p_notes: notes.value || null, p_area: area.value });
    return `Saved: ${title.value}.`;
  });
  openDialog(form);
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
    el("p", { class: "muted" }, "Tap Done when it is finished. Tap Flag if something is wrong. Tap a name to change its date or see more."),
    group("board-filters", "Filter or search", null, false, filters), lanes);
  drawLanes();
}
function drawLanes() {
  const box = $("lanes");
  if (!box) return;
  const cards = filtered(state.board.cards);
  const rank = (c) => ({ red: 0, orange: 1, yellow: 2 })[colorOf(c)] ?? 3;
  box.replaceChildren(...LANES.map(([key, label]) => {
    const list = cards.filter((c) => laneOf(c) === key);
    const small = list.length <= 6;
    const groups = groupBy(list, (c) => c.category || "other").sort((a, b) => Math.min(...a[1].map(rank)) - Math.min(...b[1].map(rank)) || a[0].localeCompare(b[0]));
    return el("section", { class: "lane", "aria-label": `${label}, ${list.length} cards` },
      el("h3", {}, el("span", {}, label), el("span", {}, String(list.length))),
      list.length ? null : el("p", { class: "muted small" }, "Nothing here."),
      groups.map(([cat, rows]) => group(`${key}/${cat}`, sentence(cat), rows.length, key === "attention" || (small && key !== "completed" && key !== "inactive"),
        groupBy(rows.sort((a, b) => rank(a) - rank(b)), (c) => c.title).map(([title, same]) => (same.length === 1 ? taskCard(same[0])
          : group(`${key}/${cat}/${title}`, title, same.length, false, same.sort((a, b) => (b.due_date || "").localeCompare(a.due_date || "")).map(taskCard)))))));
  }));
}

// ---- Dialogs ----------------------------------------------------------------
// Everything that has a date opens the same way: the dates in words, the calendar, Done, Flag. The rest is under More.
function dateLine(parts) { return el("p", { class: "dates" }, parts.filter(([, d]) => d).map(([t, d]) => el("span", {}, t + " ", el("strong", {}, fmtDate(d))))); }
function openCard(c) {
  if (c.card_kind === "task") return openTask(c.task_id);
  const today = state.board.today, done = doneAction(c), can = state.me.can_confirm;
  const button = done && el("button", { class: "btn primary", type: "button", onclick: done[1] }, done[0]);
  if (c.card_kind === "rotation") return openDialog(el("h2", { id: "dialog-title" }, c.title), rotationDates(c.template_id), el("div", { class: "row-actions" }, button),
    can && rotationCalendar(c.template_id, null, (d) => act(() => rpc("rrm_bo_rotation_log", { p_template_id: c.template_id, p_date: d, p_done: d < today }), d < today ? `Moved ${fmtDate(d)}: ${c.title}.` : `Planned for ${fmtDate(d)}: ${c.title}.`, d < today ? (id) => rpc("rrm_bo_undo", { p_task_id: id }) : null)));
  if (c.card_kind === "care_review") return openCareReview(c, button);
  if (c.card_kind === "reminder") return openDialog(el("h2", { id: "dialog-title" }, c.title), el("p", {}, c.notes || ""), dateLine([["Due", c.due_date]]), el("div", { class: "row-actions" }, button),
    state.me.is_owner && [el("p", { class: "muted" }, "Tap a day to move it."), calendar({ today, start: c.due_date > today ? c.due_date : today, marks: { [c.due_date]: ["planned", "Due"] }, allow: (d) => d >= today,
      onpick: (d) => act(() => rpc("rrm_bo_reminder_move", { p_id: reminderIdOf(c), p_date: d }), `Moved to ${fmtDate(d)}: ${c.title}.`, () => rpc("rrm_bo_reminder_move", { p_id: reminderIdOf(c), p_date: c.due_date })) })]);
  openDialog(el("h2", { id: "dialog-title" }, c.title), el("p", {}, c.notes || ""), el("div", { class: "row-actions" }, button));
}
const rot = (templateId) => state.board.rotations[templateId] || {};
function rotationDates(templateId, planned) { const x = rot(templateId); return dateLine([["Planned", planned], ["Last moved", x.last], ["Move again by", x.deadline]]); }
function rotationCalendar(templateId, planned, onpick) {
  const x = rot(templateId), today = state.board.today, marks = {};
  if (x.deadline) marks[x.deadline] = ["deadline", "By"];
  if (x.last) marks[x.last] = ["last", "Moved"];
  if (planned) marks[planned] = ["planned", "Plan"];
  return el("div", {}, el("p", { class: "muted" }, "Tap today or a later day to plan the move. Tap an earlier day if that is when it was done."),
    calendar({ today, marks, start: planned && planned > today ? planned : today, due: x.last ? [plusDays(x.last, x.min_days || 0), x.deadline] : null, onpick }));
}

async function openTask(taskId) {
  notice("");
  let data;
  try { data = await rpc("rrm_bo_task", { p_task_id: taskId }); } catch (e) { return notice(e.message, "error"); }
  const t = data.task, entries = data.entries || [];
  const today = state.board.today;
  const canAdd = state.me.can_confirm && ["scheduled", "exception", "completed", "standard"].includes(t.status) && t.work_date <= today && !tooOldForHours(t.work_date);
  const open = ["scheduled", "exception"].includes(t.status);
  const entryTable = entries.length ? el("div", { class: "table-wrap" }, el("table", {},
    el("thead", {}, el("tr", {}, ["Person", "Start", "End", "Time", "Status", "Recorded by", ""].map((h) => el("th", {}, h)))),
    el("tbody", {}, entries.map((e) => el("tr", {},
      el("td", {}, personName(e.person_code)),
      el("td", {}, new Date(e.started_at).toLocaleString("en-US", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" })),
      el("td", {}, new Date(e.ended_at).toLocaleTimeString("en-US", { timeZone: TZ, timeStyle: "short" })),
      el("td", {}, mins(e.minutes)),
      el("td", {}, e.status === "voided" ? `Voided: ${e.void_reason}` : "Confirmed"),
      el("td", {}, `${personName(e.confirmed_by_person)}, ${new Date(e.recorded_at).toLocaleString("en-US", { timeZone: TZ, dateStyle: "short", timeStyle: "short" })}`),
      el("td", {}, state.me.can_confirm && e.status === "confirmed" ? [el("button", { class: "btn small", type: "button", onclick: () => editEntry(e, t) }, "Edit"), " ", el("button", { class: "btn small danger", type: "button", onclick: () => voidEntry(e.id, taskId) }, "Void")] : "")))))) : null;

  const c = { ...t, card_kind: "task", task_id: t.id, status: t.status, due_date: t.work_date };
  const rotation = isRotation(t), can = state.me.can_confirm, flag = flagOf(c);
  const done = open && doneAction(c);
  const note = el("input", { type: "text", maxlength: "200", placeholder: "Optional: what is wrong", "aria-label": "What is wrong (optional)" });
  const move = (d) => act(() => rpc("rrm_bo_reschedule", { p_task_id: t.id, p_date: d }), `Moved to ${fmtDate(d)}: ${t.title}.`, () => rpc("rrm_bo_reschedule", { p_task_id: t.id, p_date: t.work_date }));
  const wasDone = (d) => act(() => rpc("rrm_bo_done", { p_task_id: t.id, p_date: d }), `Moved ${fmtDate(d)}: ${t.title}.`, open ? () => rpc("rrm_bo_undo", { p_task_id: t.id }) : t.actual_date ? () => rpc("rrm_bo_done", { p_task_id: t.id, p_date: t.actual_date }) : null);
  let dates = null;
  if (can && rotation && open) dates = rotationCalendar(t.template_id, t.work_date, (d) => (d < today ? wasDone(d) : move(d)));
  else if (can && rotation && t.status === "standard") dates = el("div", {}, el("p", { class: "muted" }, "Wrong day? Tap the day it was really moved."), calendar({ today, start: t.actual_date || t.work_date, marks: t.actual_date ? { [t.actual_date]: ["last", "Moved"] } : {}, allow: (d) => d <= today, onpick: wasDone }));
  else if (can && open && !isRoutine(t)) dates = el("div", {}, el("p", { class: "muted" }, "Tap a day to move it."), calendar({ today, start: t.work_date, marks: { [t.work_date]: ["planned", "Plan"] }, onpick: move }));
  openDialog(
    el("h2", { id: "dialog-title" }, t.title),
    rotation ? rotationDates(t.template_id, open ? t.work_date : null) : dateLine([[open ? "Planned" : "Day", t.work_date]]),
    flag ? statusTag(c) : null,
    el("div", { class: "row-actions" }, done ? el("button", { class: "btn primary", type: "button", onclick: done[1] }, done[0]) : null,
      can && open && t.work_date <= today ? el("button", { class: "btn", type: "button", onclick: () => act(() => rpc("rrm_bo_mark_not_done", { p_task_id: t.id, p_reason: NO_REASON }), `Did not happen: ${t.title}.`, () => rpc("rrm_bo_undo", { p_task_id: t.id })) }, "Did not happen") : null,
      can && ["standard", "not_done"].includes(t.status) ? el("button", { class: "btn", type: "button", onclick: () => reopenTask(t, entries) }, "Reopen") : null),
    can && (open || flag) ? el("div", { class: "flag-box" }, el("span", { class: "muted" }, "Something wrong?"), note, flagChoices(c, note)) : null,
    dates,
    group("task-more", "More: hours, notes and edits", null, false,
      el("p", { class: "muted" }, `${areaName(t.area)} · ${sentence(t.category || "")}${t.planned_minutes ? " · Usually " + mins(t.planned_minutes) : ""}`),
      t.notes ? el("p", { class: "muted" }, t.notes) : null,
      entries.length ? el("h3", {}, "Recorded time") : null, entryTable,
      canAdd ? confirmForm(t, entries.length > 0) : null,
      el("div", { class: "row-actions" },
        state.me.is_owner ? el("button", { class: "btn", type: "button", onclick: () => editTask(t) }, "Edit this task") : null,
        can && t.status === "completed" ? el("button", { class: "btn", type: "button", onclick: () => reopenTask(t, entries) }, "Reopen") : null)));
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
  const submit = el("button", { class: "btn primary", type: "submit" }, adding ? "Add this time" : "Save hours");
  const form = el("form", {},
    el("h3", {}, adding ? "Add more time" : "Record hours (optional)"),
    prefill.start ? el("p", { class: "hint" }, `The times below start from the planned length (${mins(planned)}) ending now. Change them to what really happened before you confirm.`)
      : el("p", { class: "hint" }, "Enter the real start and end times. Nothing is filled in from the plan. " + OVERNIGHT),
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
      let endDate;
      try { endDate = endDay(g("date"), g("start"), g("end")); } catch (e) { return notice(e.message, "error"); }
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

function editEntry(e, t) {
  const a = etParts(new Date(e.started_at)), b = etParts(new Date(e.ended_at));
  const row = el("div", { class: "contrib" }, el("label", { class: "field" }, "Who did it", personSelect(e.person_code)),
    el("label", { class: "field" }, "Date", el("input", { type: "date", name: "date", value: a.date, max: state.board.today, required: true })),
    el("label", { class: "field" }, "Start", el("input", { type: "time", name: "start", value: a.time, required: true })),
    el("label", { class: "field" }, "End", el("input", { type: "time", name: "end", value: b.time, required: true })));
  const go = el("button", { class: "btn primary", type: "submit" }, "Save change");
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Edit time: " + t.title), el("p", { class: "muted" }, "The earlier version stays in the history. " + OVERNIGHT), row,
    el("div", { class: "row-actions" }, go, el("button", { class: "btn", type: "button", onclick: () => openTask(t.id) }, "Back")));
  onSubmit(form, go, async () => {
    const x = readTimes(row);
    await rpc("rrm_bo_edit_entry", { p_entry_id: e.id, p_person: x.person_code, p_started_at: x.started_at, p_ended_at: x.ended_at, p_reason: null });
    return "Time corrected.";
  });
  openDialog(form);
}
function reopenTask(t, entries) {
  const n = entries.filter((e) => e.status === "confirmed").length;
  const go = el("button", { class: "btn primary", type: "submit" }, "Reopen");
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Reopen: " + t.title),
    el("p", {}, `It goes back to waiting for you and will not close by itself.${n ? ` Its ${n} time entr${n === 1 ? "y" : "ies"} will be voided and kept in the history.` : ""}`),
    el("div", { class: "row-actions" }, go, el("button", { class: "btn", type: "button", onclick: () => openTask(t.id) }, "Back")));
  onSubmit(form, go, async () => { await rpc("rrm_bo_reopen", { p_task_id: t.id }); return `Reopened: ${t.title}.`; });
  openDialog(form);
}
function editTask(t) {
  const title = el("input", { type: "text", value: t.title, required: true, maxlength: "200" }), category = el("input", { type: "text", value: t.category, required: true, maxlength: "60" });
  const locked = !["scheduled", "exception"].includes(t.status);
  const date = el("input", { type: "date", value: t.work_date, required: true, disabled: locked }), planned = el("input", { type: "number", min: "1", max: "1440", value: t.planned_minutes });
  const area = areaSelect(t.area);
  const entity = el("select", {}, el("option", { value: "" }, "Not attributed yet"), state.board.entities.map((e) => { const o = el("option", { value: e.code }, `${e.code} — ${e.name}`); if (e.code === t.entity_code) o.selected = true; return o; }));
  const go = el("button", { class: "btn primary", type: "submit" }, "Save task");
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Edit task"), el("p", { class: "muted" }, "This changes only this one day. To change the chore every day, use Settings." + (locked ? " Reopen the task to change its date." : "")),
    el("div", { class: "filters" }, el("label", { class: "field" }, "Name", title), el("label", { class: "field" }, "Category", category), el("label", { class: "field" }, "Type of work", area),
      el("label", { class: "field" }, "Date", date), el("label", { class: "field" }, "Planned minutes", planned), el("label", { class: "field" }, "Organization", entity)),
    el("div", { class: "row-actions" }, go, el("button", { class: "btn", type: "button", onclick: () => openTask(t.id) }, "Back")));
  onSubmit(form, go, async () => {
    await rpc("rrm_bo_task_edit", { p_task_id: t.id, p_title: title.value, p_category: category.value, p_area: area.value, p_work_date: date.value, p_planned: planned.value ? Number(planned.value) : null, p_entity_code: entity.value || null });
    return `Saved: ${title.value}.`;
  });
  openDialog(form);
}

function voidEntry(entryId, taskId) {
  const reason = el("textarea", { maxlength: "300", placeholder: "For example: wrong person, wrong time" });
  const form = el("form", {}, el("h2", { id: "dialog-title" }, "Void this time entry"),
    el("p", { class: "muted" }, "The entry stays in the history marked as voided, with your reason. You can then add the correct time."),
    el("label", { class: "field" }, "Reason (optional)", reason),
    el("div", { class: "row-actions" }, el("button", { class: "btn danger", type: "submit" }, "Void entry"),
      el("button", { class: "btn", type: "button", onclick: () => openTask(taskId) }, "Back")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try { await rpc("rrm_bo_void_entry", { p_entry_id: entryId, p_reason: reason.value.trim() || NO_REASON }); await loadBoard(); openTask(taskId); notice("Entry voided.", "success"); }
    catch (e) { notice(e.message, "error"); }
  });
  openDialog(form);
}

function openCareReview(c, button) {
  const today = state.board.today;
  const review = (next, end) => rpc("rrm_bo_review_temporary_care", { p_template_id: c.template_id, p_next_review: next, p_end_date: end, p_reason: end ? "Ended by the owner" : null });
  const ended = el("div", { class: "hidden" }, el("p", { class: "muted" }, "Tap the day it ended."), calendar({ today, allow: (d) => d <= today, onpick: (d) => act(() => review(null, d), `Ended ${fmtDate(d)}: ${c.title}.`) }));
  openDialog(el("h2", { id: "dialog-title" }, c.title), el("p", {}, "Is this extra care still needed?"),
    state.me.can_confirm ? el("div", { class: "row-actions" }, button, el("button", { class: "btn", type: "button", onclick: () => ended.classList.toggle("hidden") }, "It ended")) : null,
    state.me.can_confirm ? [ended, el("p", { class: "muted" }, "Still needed? Tap a day to be asked again."), calendar({ today, allow: (d) => d > today, marks: c.due_date ? { [c.due_date]: ["planned", "Due"] } : {}, onpick: (d) => act(() => review(d, null), `Next review ${fmtDate(d)}.`) })] : null);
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
function coverageTable(rows, ym) {
  if (!rows.length) return el("div", {}, el("h3", {}, "On-site coverage"), el("p", { class: "muted" }, "No full days logged yet this month. Each day is logged after midnight."));
  const areas = [...new Set(rows.map((c) => c.name))], hrs = (m) => (m / 60).toFixed(1);
  return el("div", {}, el("h3", {}, "On-site coverage"),
    el("p", { class: "muted" }, "Logged automatically from your standing schedule. Coverage is not labor hours and names no person."),
    el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, ["Service", "Days", "Hours covered", "Hours not covered"].map((h) => el("th", {}, h)))),
      el("tbody", {}, areas.map((n) => { const x = rows.filter((c) => c.name === n), gap = x.reduce((t, c) => t + c.gap_minutes, 0), all = x.reduce((t, c) => t + c.minutes, 0);
        return el("tr", {}, el("td", {}, n), el("td", {}, String(x.length)), el("td", {}, hrs(all - gap)), el("td", {}, hrs(gap))); })))),
    el("details", {}, el("summary", {}, "Every day"), el("div", { class: "table-wrap" }, el("table", {}, el("tbody", {}, rows.map((c) => el("tr", {},
      el("td", {}, fmtDate(c.date)), el("td", {}, c.name), el("td", {}, `${hrs(c.minutes - c.gap_minutes)} h`), el("td", {}, `${c.notes || ""}${c.source === "person" ? " (edited)" : ""}`),
      el("td", {}, state.me.can_confirm ? el("button", { class: "btn small", type: "button", onclick: () => coverageForm(c, ym) }, "Edit") : ""))))))));
}
function coverageForm(c, ym) {
  const gap = el("input", { type: "number", min: "0", max: String(c.minutes), value: String(c.gap_minutes), required: true }), notes = el("textarea", { maxlength: "300" });
  notes.value = c.notes || "";
  const go = el("button", { class: "btn primary", type: "submit" }, "Save");
  const form = el("form", {}, el("h2", { id: "dialog-title" }, `${c.name}, ${fmtDate(c.date)}`),
    el("label", { class: "field" }, "Minutes without coverage", gap), el("div", { style: "height:12px" }), el("label", { class: "field" }, "Notes", notes), el("div", { class: "row-actions" }, go, cancelBtn()));
  onSubmit(form, go, async () => { await rpc("rrm_bo_coverage_edit", { p_id: c.id, p_gap_minutes: Number(gap.value), p_notes: notes.value }); await loadReport(ym); return "Coverage saved."; });
  openDialog(form);
}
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
      el("span", { class: "stat" }, el("b", {}, (r.entries.reduce((s, e) => s + (e.status === "confirmed" ? Number(e.extra_minutes || 0) : 0), 0) / 60).toFixed(1)), "of those outside normal hours"),
      el("span", { class: "stat" }, el("b", {}, String(t.completed ?? 0)), "tasks confirmed"),
      el("span", { class: "stat" }, el("b", {}, String(t.normal_total ?? 0)), "normal operations"),
      el("span", { class: "stat" }, el("b", {}, String(t.not_done ?? 0)), "recorded not done"),
      el("span", { class: "stat" }, el("b", {}, String(t.open ?? 0)), "still open"),
      el("span", { class: "stat" }, el("b", {}, ((t.planned_minutes_all_tasks || 0) / 60).toFixed(1)), "planned hours (plan only)")),
    t.normal_total ? el("p", { class: "muted" }, `Normal operations: ${t.normal_total} task(s), ${t.normal_automatic} closed automatically. They were planned at ${(t.normal_planned_minutes / 60).toFixed(1)} hours, but nobody recorded times, so they are not in confirmed hours.`) : null,
    t.unattributed_completed ? el("p", { class: "hint" }, `${t.unattributed_completed} confirmed task(s) have no organization (FFN or RRM) yet. Attribute them before using this report for a grant.`) : null,
    el("p", { class: audit.broken || audit.anchor_ok === false ? "hint" : "muted" }, audit.broken || audit.anchor_ok === false
      ? `Audit history check FAILED: ${audit.broken ? `${audit.broken} record(s) do not match, starting at #${audit.first_broken_seq}` : `records after the daily checkpoint #${audit.anchor_seq} are missing or changed`}. Do not rely on this month's records until this is explained.`
      : `Audit history check passed: ${audit.total} records, unbroken chain. Fingerprint ${String(audit.last_hash || "").slice(0, 16)}…`),
    coverageTable(r.coverage || [], ym),
    el("h3", {}, "By organization, person and category"),
    el("div", { class: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, ["Organization", "Person", "Category", "Tasks", "Confirmed time"].map((h) => el("th", {}, h)))),
      el("tbody", {}, r.summary.length ? r.summary.map((x) => el("tr", {}, el("td", {}, x.entity_code || "Not attributed"), el("td", {}, personName(x.actual_person)),
        el("td", {}, x.category || ""), el("td", {}, String(x.completed_tasks)), el("td", {}, mins(Number(x.confirmed_minutes))))) :
        el("tr", {}, el("td", { colspan: "5" }, "No confirmed labor this month."))))),
    group("report-entries", "Every time entry", r.entries.length, false, el("div", { class: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, ["Task", "Person", "Start (ET)", "End (ET)", "Time", "Outside normal hours", "Org", "Confirmed by", "Recorded (ET)", "Flags"].map((h) => el("th", {}, h)))),
      el("tbody", {}, r.entries.map((e) => el("tr", {}, el("td", {}, e.task), el("td", {}, personName(e.person)), el("td", {}, e.started_et), el("td", {}, e.ended_et),
        el("td", {}, mins(e.minutes)), el("td", {}, e.extra_minutes ? mins(e.extra_minutes) : "—"), el("td", {}, e.entity || "—"), el("td", {}, personName(e.confirmed_by)), el("td", {}, e.recorded_et),
        el("td", {}, [e.status === "voided" ? "VOIDED: " + e.void_reason : "", e.recorded_late ? "recorded late" : "", e.times_prefilled_unchanged ? "plan times kept" : ""].filter(Boolean).join("; ")))))))),
    el("div", { class: "row-actions no-print" },
      el("button", { class: "btn", type: "button", onclick: () => downloadCSV("summary") }, "Download summary (CSV)"),
      el("button", { class: "btn", type: "button", onclick: () => downloadCSV("entries") }, "Download all entries (CSV)"),
      el("button", { class: "btn", type: "button", onclick: () => window.print() }, "Print")));
}
function downloadCSV(kind) {
  if (!lastReport) return;
  const rows = kind === "summary"
    ? [["month", "organization", "person", "category", "tasks", "confirmed_minutes"], ...lastReport.summary.map((x) => [lastReport.month, x.entity_code || "", x.actual_person, x.category || "", x.completed_tasks, x.confirmed_minutes])]
    : [["entry_id", "task_id", "task", "category", "organization", "scheduled_date", "person", "start_et", "end_et", "minutes", "outside_normal_hours_minutes", "status", "confirmed_by", "recorded_et", "recorded_late", "plan_times_kept", "void_reason"],
       ...lastReport.entries.map((e) => [e.entry_id, e.task_id, e.task, e.category, e.entity || "", e.scheduled_date, e.person, e.started_et, e.ended_et, e.minutes, e.extra_minutes, e.status, e.confirmed_by, e.recorded_et, e.recorded_late, e.times_prefilled_unchanged, e.void_reason || ""])];
  const csv = rows.map((r) => r.map((v) => {
    let s = String(v ?? "");
    if (/^[=+\-@]/.test(s)) s = "'" + s; // keep spreadsheet formulas from running
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(",")).join("\n");
  const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: `rrm-labor-${kind}-${lastReport.month.slice(0, 7)}.csv` });
  document.body.append(a); a.click(); a.remove();
}

// ---- Settings (owner only) --------------------------------------------------
const check = (on, label) => { const i = el("input", { type: "checkbox" }); i.checked = !!on; return [i, el("label", { class: "pick" }, i, el("span", {}, label))]; };
function saveForm(form, work) {
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try { await work(); await loadBoard(); notice("Saved.", "success"); renderSettings(); } catch (e) { notice(e.message, "error"); }
  });
  return form;
}
function systemForm() {
  const m = state.board.mode;
  const [build, buildL] = check(m.build_mode, "Build mode: nothing is locked, older hours and dates can be changed");
  const [auto, autoL] = check(m.auto_close, "Close daily chores overnight as normal operations");
  const from = el("input", { type: "date", required: true, value: m.auto_from, max: state.board.today });
  return saveForm(el("form", {}, buildL, autoL, el("div", { class: "filters" }, el("label", { class: "field" }, "Close chores from this date on", from),
    el("button", { class: "btn primary", type: "submit" }, "Save"))),
    () => rpc("rrm_bo_save_system", { p_build_mode: build.checked, p_auto_close: auto.checked, p_auto_from: from.value }));
}
function areaForm(a) {
  const name = el("input", { type: "text", required: true, value: a.name, maxlength: "80" });
  const opens = el("input", { type: "time", value: a.opens }), closes = el("input", { type: "time", value: a.closes });
  const [day, dayL] = check(a.all_day, "24 hours"), [log, logL] = check(a.auto_log, "Log coverage every day");
  const from = el("input", { type: "date", value: a.auto_from, max: state.board.today }), what = el("input", { type: "text", value: a.statement || "", maxlength: "200" });
  const times = [el("label", { class: "field" }, "Opens", opens), el("label", { class: "field" }, "Closes", closes)];
  const logs = [el("label", { class: "field" }, "Log from", from), el("label", { class: "field", style: "flex:1" }, "What the log says", what)];
  const sync = () => { times.forEach((n) => n.classList.toggle("hidden", day.checked)); logs[0].classList.toggle("hidden", !log.checked); };
  day.addEventListener("change", sync); log.addEventListener("change", sync); sync();
  return saveForm(el("form", { class: "panel inset" }, el("div", { class: "filters" }, el("label", { class: "field" }, "Service", name), times, dayL, logL, logs,
    el("button", { class: "btn primary", type: "submit" }, "Save"))),
    () => rpc("rrm_bo_save_area", { p_area: a.area, p_name: name.value, p_opens: opens.value || null, p_closes: closes.value || null, p_all_day: day.checked, p_auto_log: log.checked, p_auto_from: from.value || null, p_statement: what.value }));
}
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function choreList(chores) {
  const when = (c) => (c.recurrence === "window" ? `Every ${c.min_days === c.max_days ? c.max_days : c.min_days + " to " + c.max_days} days` : c.weekdays.length === 7 ? "Every day" : c.weekdays.map((d) => DAYS[d]).join(", "));
  return el("div", {}, el("p", { class: "muted" }, "This list creates the tasks each day."),
    el("button", { class: "btn primary", type: "button", onclick: () => choreForm(null) }, "+ Add"),
    el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, ["Name", "When", "Planned", "Type of work", ""].map((h) => el("th", {}, h)))),
      el("tbody", {}, chores.map((c) => el("tr", {}, el("td", {}, c.title + (c.active ? "" : " (paused)")), el("td", {}, when(c)), el("td", {}, mins(c.minutes)), el("td", {}, areaName(c.area)),
        el("td", {}, el("button", { class: "btn small", type: "button", "aria-label": "Edit " + c.title, onclick: () => choreForm(c) }, "Edit"))))))));
}
function choreForm(c) {
  const v = c || { title: "", category: "animal care", area: "operations", minutes: null, weekdays: [0, 1, 2, 3, 4, 5, 6], active: true, recurrence: "daily", min_days: 3, max_days: 7 };
  const title = el("input", { type: "text", required: true, maxlength: "200", value: v.title }), category = el("input", { type: "text", required: true, maxlength: "60", value: v.category });
  const minutes = el("input", { type: "number", min: "1", max: "1440", value: v.minutes }), area = areaSelect(v.area);
  const kind = el("select", { disabled: !!c }, [["daily", "Chore on set days"], ["window", "Rotation (every few days)"]].map(([k, t]) => { const o = el("option", { value: k }, t); if (k === v.recurrence) o.selected = true; return o; }));
  const days = DAYS.map((d, i) => check(v.weekdays.includes(i), d)), dayBox = el("div", { class: "filters" }, days.map((x) => x[1]));
  const lo = el("input", { type: "number", min: "1", max: "365", value: v.min_days }), hi = el("input", { type: "number", min: "1", max: "365", value: v.max_days });
  const gapBox = el("div", { class: "filters" }, el("label", { class: "field" }, "Fewest days between moves", lo), el("label", { class: "field" }, "Most days between moves", hi));
  const sync = () => { dayBox.classList.toggle("hidden", kind.value !== "daily"); gapBox.classList.toggle("hidden", kind.value !== "window"); };
  kind.addEventListener("change", sync); sync();
  const [active, activeL] = check(v.active, "Active (uncheck to pause)");
  const go = el("button", { class: "btn primary", type: "submit" }, "Save");
  const form = el("form", {}, el("h2", { id: "dialog-title" }, c ? "Edit " + c.title : "Add a chore or rotation"),
    el("div", { class: "filters" }, el("label", { class: "field" }, "Name", title), el("label", { class: "field" }, "Category", category), el("label", { class: "field" }, "Type of work", area),
      el("label", { class: "field" }, "Planned minutes", minutes), el("label", { class: "field" }, "Kind", kind)), dayBox, gapBox, activeL,
    el("div", { class: "row-actions" }, go, cancelBtn()));
  onSubmit(form, go, async () => {
    await rpc("rrm_bo_chore_save", { p_id: c ? c.id : null, p_title: title.value, p_category: category.value, p_area: area.value, p_minutes: minutes.value ? Number(minutes.value) : null,
      p_weekdays: days.map((x, i) => (x[0].checked ? i : -1)).filter((i) => i >= 0), p_active: active.checked, p_recurrence: kind.value,
      p_min_days: kind.value === "window" ? Number(lo.value) : null, p_max_days: kind.value === "window" ? Number(hi.value) : null });
    renderSettings();
    return `Saved: ${title.value}.`;
  });
  openDialog(form);
}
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
  const chores = await rpc("rrm_bo_chores").catch((e) => { notice(e.message, "error"); return []; });
  p.replaceChildren(el("h2", {}, "Settings"), group("set-system", "System", null, true, systemForm()), group("set-hours", "Hours", state.board.areas.length, false, state.board.areas.map(areaForm)),
    group("set-chores", "Chores and rotations", chores.length, false, choreList(chores)), group("set-people", "People and sign-ins", accounts.length, false,
    el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, ["Person", "Linked sign-in", "Can confirm", "Linked on"].map((h) => el("th", {}, h)))),
      el("tbody", {}, accounts.map((a) => el("tr", {}, el("td", {}, a.name), el("td", {}, a.email || "Not linked yet"), el("td", {}, a.linked ? (a.can_confirm ? "Yes" : "No") : "—"),
        el("td", {}, a.linked_at ? new Date(a.linked_at).toLocaleDateString("en-US", { timeZone: TZ }) : "—")))))), form));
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
  if (state.me.is_owner) { $("tab-projects").classList.remove("hidden"); $("tab-settings").classList.remove("hidden"); $("tab-records").classList.remove("hidden"); $("tab-billing").classList.remove("hidden"); $("tab-photos").classList.remove("hidden"); }
  for (const t of ["today", "board", "projects", "reports", "records", "billing", "photos", "settings"]) $("tab-" + t).addEventListener("click", () => showTab(t));
  $("loading").classList.add("hidden");
  $("content").classList.remove("hidden");
}
start().catch((e) => { $("loading").classList.add("hidden"); notice(e.message || String(e), "error"); });
