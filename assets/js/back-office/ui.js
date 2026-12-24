// Shared back office pieces. Every tab uses these, so grouping, pop-ups and calendars work the same everywhere.
// AI-Agent: Claude (claude-opus-5-6) · Session: Back office select all, normal days and extra time (2026-12-24)
// Owner rules 2026-12-24 (docs/rrm-back-office/README.md, "Screen standards"):
//   * long lists are grouped by category and collapsed;  * pop-ups close when you click outside them;
//   * dates are picked on a calendar;  * actions save in one tap and offer Undo.
export function el(tag, attrs = {}, ...kids) {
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
export const fill = (node, ...kids) => node.replaceChildren(...kids.filter((x) => x != null && x !== false));

// ---- Messages, with an optional action such as Undo ---------------------------
export function notice(msg, kind = "", action) {
  const n = document.getElementById("notice");
  n.className = "notice" + (msg ? " visible " + kind : "");
  fill(n, msg || "", action ? el("button", { class: "btn small", type: "button", onclick: () => { notice(""); action.run(); } }, action.label) : null);
}

// ---- Pop-ups --------------------------------------------------------------------
let typed = false;
function dialogNode() {
  const d = document.getElementById("dialog");
  if (d.dataset.ready) return d;
  d.dataset.ready = "1";
  const outside = (e) => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  let startedOutside = false; // so dragging to select text never closes the pop-up
  d.addEventListener("pointerdown", (e) => { startedOutside = outside(e); });
  d.addEventListener("click", (e) => { if (startedOutside && outside(e)) dismiss(); });
  d.addEventListener("cancel", (e) => { e.preventDefault(); dismiss(); });
  d.addEventListener("input", () => { typed = true; });
  function dismiss() {
    const unsaved = typed;
    d.close();
    if (unsaved) notice("Closed without saving.", "", { label: "Open it again", run: () => { typed = true; d.showModal(); } });
  }
  return d;
}
export function openDialog(...content) {
  const d = dialogNode();
  typed = false;
  fill(document.getElementById("dialog-body"), ...content);
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}
export function closeDialog() { typed = false; dialogNode().close(); }

// ---- Groups: a heading with a count that opens and closes, and remembers which ------
const opened = new Map();
export function group(key, label, count, open, ...kids) {
  const d = el("details", { class: "group", open: opened.has(key) ? opened.get(key) : open },
    el("summary", {}, el("span", {}, label), count == null ? null : el("span", { class: "group-count" }, String(count))), el("div", { class: "group-body" }, ...kids));
  d.addEventListener("toggle", () => opened.set(key, d.open));
  return d;
}
export function groupBy(rows, key) {
  const m = new Map();
  for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return [...m];
}
export const sentence = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// ---- Month calendar -------------------------------------------------------------------
// marks: { "2026-12-25": ["planned", "Planned"] }; window: [from, to] shades the days it is due.
const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
export function calendar({ today, marks = {}, due, allow = () => true, start, onpick }) {
  const box = el("div", { class: "cal" });
  let [y, m] = (start || today).split("-").map(Number); m -= 1;
  const long = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  function step(n) { m += n; if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; } draw(); }
  function draw() {
    const first = new Date(Date.UTC(y, m, 1)).getUTCDay(), days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const cells = Array.from({ length: first }, () => el("span", {}));
    for (let i = 1; i <= days; i++) {
      const d = iso(y, m, i), mark = marks[d];
      const cls = ["cal-day", d === today && "is-today", due && due[0] && due[1] && d >= due[0] && d <= due[1] && "is-due", mark && "is-" + mark[0]].filter(Boolean).join(" ");
      cells.push(el("button", { class: cls, type: "button", disabled: !allow(d), "aria-label": [long(d), d === today && "today", mark && mark[1]].filter(Boolean).join(", "), onclick: () => onpick(d) }, String(i), mark ? el("small", {}, mark[1]) : d === today ? el("small", {}, "Today") : null));
    }
    fill(box, el("div", { class: "cal-head" }, el("button", { class: "btn small", type: "button", "aria-label": "Previous month", onclick: () => step(-1) }, "‹"),
      el("strong", { "aria-live": "polite" }, new Date(Date.UTC(y, m, 15)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })),
      el("button", { class: "btn small", type: "button", "aria-label": "Next month", onclick: () => step(1) }, "›")),
      el("div", { class: "cal-grid" }, ["S", "M", "T", "W", "T", "F", "S"].map((x) => el("span", { class: "cal-dow", "aria-hidden": "true" }, x)), cells));
  }
  draw();
  return box;
}
