// RRM Back Office — Invoices & Receipts tab (owner only).
// AI-Agent: Claude (claude-opus-5-6) · Session: Zoho receipts and back office invoices (2026-12-23)
// Every read and write goes through the rrm_bo_billing_* database functions, which require the owner
// account server-side; nothing here is a security boundary. Records do not post to Zoho Books.
// Saved items are owner-managed; courses and workshops come live from the website catalog (one price list).
import { supabase } from "../supabase-client.js";
import { emailHtml } from "./billing-email.js?v=2";

const LOGO = "assets/brand/Faith%20Family%20Nature%20Church/ffn-church-logo.png";
// Default wording. The owner can change every label; changes are stored in settings.lab.
const LABELS = {
  invoice: "Invoice", receipt: "Payment Receipt", invNo: "Invoice number", recNo: "Receipt number",
  invDate: "Invoice date", recDate: "Receipt date", dueDate: "Due date", terms: "Payment terms", forInv: "Applied to invoice",
  billTo: "Bill to", receivedFrom: "Received from", student: "Student", period: "Service dates", item: "Description", qty: "Quantity", rate: "Unit price", amount: "Amount",
  sub: "Subtotal", disc: "Discount", salesTax: "Sales tax", total: "Total", paid: "Payments applied", bal: "Balance due", received: "Amount received",
  pay: "Payment details", tendered: "Cash tendered", change: "Change due", notes: "Memo", tc: "Terms and conditions", tax: "Tax ID",
  stPaid: "Paid in full", stPart: "Partially paid", stOpen: "Open", stVoid: "Void",
};
const DEFAULTS = () => ({
  name: "Faith Family & Nature Church, Inc.", tag: "Faith, Family & Nature",
  contact: "ffnchurch@proton.me\nrebelranchministries.org", logo: "", acc: "#24382b", tax: "42-2021682",
  pre: { invoice: "FFN-INV-", receipt: "FFN-REC-" }, notes: "Thanks for your business.",
  tc: "We offer 10% cash discounts. Payment Plans available upon request. Payment plans are subject to approval.",
  lab: { ...LABELS }, fields: [], sections: [],
  // Florida 6% + Gilchrist surtax (Dept. of Revenue DR-15DSS: 1% for 2026, 2% for 2027). Owner edits these.
  // "home" rates are chosen by the document date and applied to every new document (owner decision 2026-12-23).
  rates: [{ n: "Gilchrist County, FL", r: "7", from: "", home: true }, { n: "Gilchrist County, FL", r: "8", from: "2027-01-01", home: true }],
  // Processing cost built into the price of every saved item. Website programs keep their published price.
  markup: "3",
  m: [{ n: "Cash", cash: true, r: "" }, { n: "Cash App", r: "Cash App reference number" }, { n: "PayPal", r: "PayPal transaction ID" },
    { n: "Zelle", r: "Zelle confirmation number" }, { n: "Venmo", r: "Venmo transaction ID" }, { n: "Check", r: "Check number" },
    { n: "Card", r: "Card authorization code" }, { n: "Other", r: "Reference number" }],
});
const PLACES_F = [["top", "Top right, with the dates"], ["cust", "Under the customer name"], ["tot", "Under the total"], ["pay", "In payment details"]];
const PLACES_S = [["above", "Above the line items"], ["below", "Below payment details"], ["end", "At the very bottom"]];
const st = { loaded: false, set: null, rows: [], d: null, dirty: false, view: "list", items: [], programs: [], cat: "" };
const PROGRAMS = "Classes and programs (website prices)";
let el, fill, notice, openDialog, closeDialog, group, groupBy, setTimer, setChain = Promise.resolve();
const $ = (id) => document.getElementById(id);

async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || "Request failed");
  return data;
}
// ---- Money: whole cents only ------------------------------------------------
const cents = (x) => { const n = parseFloat(String(x ?? "").replace(/[$,\s]/g, "")); return isFinite(n) ? Math.round((n + Number.EPSILON) * 100) : 0; };
const money = (v) => (v < 0 ? "-" : "") + "$" + (Math.abs(v) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plain = (v) => (v / 100).toFixed(2);
const lineTotal = (i) => Math.round((parseFloat(i.q) || 0) * cents(i.r));
function calc(d) {
  const sub = d.items.reduce((s, i) => s + lineTotal(i), 0), dis = Math.round(sub * (parseFloat(d.disc) || 0) / 100), adj = cents(d.adj);
  const rate = Math.max(0, parseFloat(d.taxRate) || 0), base = d.items.reduce((s, i) => s + (i.tx ? lineTotal(i) : 0), 0);
  const tax = !rate || !base ? 0 : Math.round((base - Math.round(base * (parseFloat(d.disc) || 0) / 100)) * rate / 100 + 1e-9);
  const total = sub - dis + adj + tax, paid = d.pays.reduce((s, p) => s + cents(p.amt), 0);
  return { sub, dis, adj, rate: base ? rate : 0, tax, total, paid, bal: total - paid };
}
const sell = (c) => Math.round(c * (1 + Math.max(0, parseFloat(st.set.markup) || 0) / 100) + 1e-6);
// The home tax rate in force on a date: the latest one that has started.
const homeRate = (date) => st.set.rates.filter((r) => r.home && (r.from || "") <= (date || "")).sort((a, b) => (a.from || "").localeCompare(b.from || "")).pop();
function autoTax(d) { if (!d.taxAuto) return; const r = homeRate(d.date); d.taxRate = r ? r.r : ""; d.taxPlace = r ? r.n : ""; }
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const fmt = (s) => { if (!s) return ""; const [y, a, b] = s.split("-").map(Number); return new Date(Date.UTC(y, a - 1, b, 12)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }); };
const copy = (x) => JSON.parse(JSON.stringify(x));
const btn = (t, f, c = "") => el("button", { class: "btn " + c, type: "button", onclick: f }, t);

// ---- Load and save ----------------------------------------------------------
export async function renderBilling(helpers) {
  ({ el, fill, notice, openDialog, closeDialog, group, groupBy } = helpers);
  if (!st.loaded) {
    $("panel-billing").textContent = "Loading…";
    try { await load(); } catch (e) { $("panel-billing").textContent = ""; return notice(e.message, "error"); }
    addEventListener("beforeunload", (e) => { if (st.dirty) e.preventDefault(); });
  } else freshen();
  draw();
}
// Website prices are re-read every time a document, the item list or this tab is opened.
async function refreshItems() { const c = await rpc("rrm_bo_billing_items"); st.items = c.items || []; st.programs = c.programs || []; }
const freshen = () => refreshItems().then(() => { if (st.view === "edit" && !$("bl-form")?.contains(document.activeElement)) form(); if (st.view === "items") draw(); }, (e) => notice("Website prices could not be refreshed: " + e.message, "error"));
async function load() {
  const [r] = await Promise.all([rpc("rrm_bo_billing_load"), refreshItems()]);
  const base = DEFAULTS(), s = r.settings || {};
  st.set = { ...base, ...s, pre: { ...base.pre, ...s.pre }, lab: { ...base.lab, ...s.lab } };
  st.rows = r.documents || []; st.loaded = true;
}
function saveSettings() {
  clearTimeout(setTimer);
  setTimer = setTimeout(() => {
    const snap = copy(st.set);
    setChain = setChain.then(() => rpc("rrm_bo_billing_save_settings", { p_data: snap })).then(() => say("Wording and branding saved."), (e) => notice("Branding was not saved: " + e.message, "error"));
  }, 700);
}
const say = (t) => { const n = $("bl-say"); if (n) n.textContent = t; };
const touch = () => { st.dirty = true; say("Not saved yet."); };
const fromRow = (r) => ({ ...copy(r.data), id: r.id, kind: r.kind, no: r.number, date: r.doc_date, to: r.customer, voided: !!r.voided_at, reason: r.void_reason, upd: r.updated_at, emails: r.emails || [] });
async function saveDoc() {
  const d = st.d, { id, kind, no, date, to, voided, reason, upd, emails, ...data } = d;
  const b = $("bl-save"); if (b) b.disabled = true;
  try {
    const r = await rpc("rrm_bo_billing_save", { p_id: id || null, p_kind: kind, p_number: no || null, p_doc_date: date || null, p_customer: to || "", p_data: data, p_expected: upd || null });
    putRow(r); st.d = fromRow(r); st.dirty = false; draw(); say("Saved."); notice(r.number + " saved.", "success"); return true;
  } catch (e) { notice(e.message, "error"); return false; } finally { const x = $("bl-save"); if (x) x.disabled = false; }
}
function putRow(r) { const i = st.rows.findIndex((x) => x.id === r.id); if (i < 0) st.rows.unshift(r); else st.rows[i] = r; }
function guard(next) {
  if (!st.dirty) return next();
  openDialog(el("h2", { id: "dialog-title" }, "Save your changes first?"), el("p", {}, "This document has changes that are not saved."),
    el("div", { class: "row-actions" }, btn("Save and continue", async () => { closeDialog(); if (await saveDoc()) next(); }, "primary"),
      btn("Discard changes", () => { closeDialog(); st.dirty = false; next(); }, "danger"), btn("Keep editing", closeDialog)));
}
const payment = (d) => { const m = st.set.m[0] || { n: "Other", r: "Reference number" }; return { m: m.n, cash: !!m.cash, rl: m.r, amt: plain(Math.max(0, calc(d).bal)), tend: "", ref: "", date: today() }; };
function blank(kind) {
  const inv = kind === "invoice", s = st.set;
  const d = { kind, no: "", date: today(), due: inv ? today() : "", terms: inv ? "Due on receipt" : "", to: "", email: "", contact: "", student: "", period: "", taxRate: "", taxPlace: "", taxAuto: true, items: [{ n: "", d: "", q: "1", r: "" }], disc: "", adj: "", adjL: "Adjustment", pays: [],
    notes: s.notes, tc: inv ? s.tc : "", tax: false, fields: copy(s.fields), sections: copy(s.sections) };
  autoTax(d);
  if (!inv) d.pays = [{ ...payment(d), amt: "" }];
  return d;
}
const show = (d, dirty) => { st.d = d; st.dirty = !!dirty; st.view = "edit"; draw(); freshen(); };
const create = (k) => guard(() => show(blank(k), false));
const duplicate = (kind, forInv) => guard(() => {
  const src = st.d, n = copy(src); for (const k of ["id", "voided", "reason", "upd", "emails"]) delete n[k];
  Object.assign(n, { kind, no: "", date: today() });
  if (!forInv) autoTax(n);
  if (forInv) { Object.assign(n, { forInv: src.no, tc: "", due: "", terms: "" }); if (!n.pays.length) n.pays = [payment(n)]; }
  else { n.pays = []; delete n.forInv; if (kind === "invoice") n.due = today(); }
  show(n, true);
});

// ---- Printed document -------------------------------------------------------
const editable = (get, set) => el("span", { contenteditable: "plaintext-only", spellcheck: "false", onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } },
  onblur: (e) => { const v = e.target.textContent.trim(); if (v && v !== get()) { set(v); saveSettings(); paper(); } else e.target.textContent = get(); } }, get());
const L = (k) => editable(() => st.set.lab[k], (v) => { st.set.lab[k] = v; });
const kv = (a, b, c = "") => el("div", { class: "bl-kv " + c }, el("span", {}, a), el("span", {}, b));
const extra = (d, at) => d.fields.filter((f) => f.at === at && f.v).map((f) => kv(f.l, f.v));
const extraSec = (d, at) => d.sections.filter((f) => f.at === at && (f.h || f.t)).map((f) => el("div", { class: "bl-sec" }, f.h ? el("h3", {}, f.h) : null, el("div", { class: "bl-pre" }, f.t)));
const statusOf = (d, x) => (d.voided ? ["stVoid", "void"] : x.total > 0 && x.bal <= 0 ? ["stPaid", ""] : x.paid > 0 ? ["stPart", "due"] : ["stOpen", "due"]);
function paper() {
  const P = $("bl-paper"); if (!P) return;
  const d = st.d, s = st.set, x = calc(d), R = d.kind === "receipt"; P.style.setProperty("--acc", s.acc);
  const status = statusOf(d, x);
  fill(P,
    el("div", { class: "bl-lh" }, el("img", { src: s.logo || LOGO, alt: s.name + " logo" }), el("div", {},
      el("div", { class: "bl-n" }, editable(() => s.name, (v) => { s.name = v; })), s.tag ? el("div", { class: "bl-tg" }, editable(() => s.tag, (v) => { s.tag = v; })) : null,
      el("div", { class: "bl-c" }, s.contact), d.tax ? el("div", { class: "bl-c" }, L("tax"), ": " + s.tax) : null)),
    el("div", { class: "bl-bd" },
      el("div", { class: "bl-hd" }, el("div", { class: "bl-ti" }, L(d.kind)), el("div", { class: "bl-amt" }, el("span", { class: "bl-k" }, L(R ? "received" : "bal")), el("b", {}, money(R ? x.paid : x.bal)), el("span", { class: "bl-st " + status[1] }, L(status[0])))),
      el("div", { class: "bl-meta" },
        el("div", {}, el("div", { class: "bl-k" }, L(R ? "receivedFrom" : "billTo")), el("div", { class: "bl-strong" }, d.to || "—"), d.contact ? el("div", { class: "bl-pre" }, d.contact) : null, d.student ? kv(L("student"), d.student) : null, extra(d, "cust")),
        el("div", {}, kv(L(R ? "recNo" : "invNo"), d.no || "Assigned when saved"), kv(L(R ? "recDate" : "invDate"), fmt(d.date)), !R && d.terms ? kv(L("terms"), d.terms) : null, !R && d.due ? kv(L("dueDate"), fmt(d.due)) : null, d.forInv ? kv(L("forInv"), d.forInv) : null, d.period ? kv(L("period"), d.period) : null, extra(d, "top"))),
      extraSec(d, "above"),
      el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, L("item")), el("th", { class: "bl-r" }, L("qty")), el("th", { class: "bl-r" }, L("rate")), el("th", { class: "bl-r" }, L("amount")))),
        el("tbody", {}, d.items.map((i) => el("tr", {}, el("td", {}, i.n || "—", i.d ? el("small", {}, i.d) : null), el("td", { class: "bl-r" }, i.q), el("td", { class: "bl-r" }, money(cents(i.r))), el("td", { class: "bl-r" }, money(lineTotal(i))))))),
      el("div", { class: "bl-tot" }, x.dis || x.adj || x.rate ? kv(L("sub"), money(x.sub)) : null, x.dis ? kv(el("span", {}, L("disc"), ` (${d.disc}%)`), "-" + money(x.dis)) : null, x.adj ? kv(d.adjL, money(x.adj)) : null,
        x.rate ? kv(el("span", {}, L("salesTax"), ` (${x.rate}%${d.taxPlace ? ", " + d.taxPlace : ""})`), money(x.tax)) : null,
        kv(L("total"), money(x.total)), x.paid ? kv(L("paid"), "-" + money(x.paid)) : null, kv(L("bal"), money(x.bal), "bl-big"), extra(d, "tot")),
      d.pays.length || extra(d, "pay").length ? el("div", { class: "bl-pay" }, el("h3", {}, L("pay")), d.pays.map((p) => {
        const t = cents(p.tend), a = cents(p.amt);
        return el("div", { class: "bl-pm" }, kv(p.m + (p.date ? ", " + fmt(p.date) : ""), money(a)), p.cash ? (t && t >= a ? [kv(L("tendered"), money(t)), kv(L("change"), money(t - a), "bl-strong")] : null) : p.ref ? kv(p.rl || "Reference number", p.ref) : null);
      }), extra(d, "pay")) : null,
      extraSec(d, "below"),
      d.notes ? el("div", { class: "bl-sec" }, el("h3", {}, L("notes")), el("div", { class: "bl-pre" }, d.notes)) : null,
      d.tc ? el("div", { class: "bl-sec" }, el("h3", {}, L("tc")), el("div", { class: "bl-pre" }, d.tc)) : null,
      extraSec(d, "end")));
}

// ---- Forms --------------------------------------------------------------------
const redraw = () => { touch(); paper(); form(); };
function field(o, k, label, { wide, area, set, after, ...attrs } = {}) {
  const i = el(area ? "textarea" : "input", attrs); i.value = o[k] ?? "";
  i.addEventListener("input", () => { o[k] = i.value; if (set) saveSettings(); else touch(); paper(); if (after) after(); });
  return el("label", { class: "field" + (wide ? " bl-w" : "") }, label, i);
}
function choose(label, options, value, on) {
  return el("label", { class: "field" }, label, el("select", { onchange: (e) => on(e.target.value) }, options.map(([v, t]) => el("option", { value: v, selected: v === value }, t))));
}
const check = (label, on, change) => { const c = el("input", { type: "checkbox", onchange: (e) => change(e.target.checked) }); c.checked = !!on; return el("label", { class: "bl-chk bl-w" }, c, label); };
const DEC = { inputmode: "decimal" };
// Shared editor for owner-added fields and sections (one document, or the starting set for new documents).
function extrasEditor(o, change, set) {
  const row = (arr, n, kids) => el("div", { class: "bl-box" }, el("div", { class: "bl-f" }, kids), el("div", { class: "row-actions" },
    n > 0 ? btn("Move up", () => { arr.splice(n - 1, 0, arr.splice(n, 1)[0]); change(); }, "small") : null, btn("Remove", () => { arr.splice(n, 1); change(); }, "small")));
  return [
    o.fields.map((f, n) => row(o.fields, n, [field(f, "l", "Field name", { set, maxlength: "80" }), choose("Where it goes", PLACES_F, f.at, (v) => { f.at = v; change(); }), field(f, "v", "What it says", { wide: true, set })])),
    o.sections.map((f, n) => row(o.sections, n, [field(f, "h", "Section heading", { set, maxlength: "80" }), choose("Where it goes", PLACES_S, f.at, (v) => { f.at = v; change(); }), field(f, "t", "Section text", { wide: true, area: true, set })])),
    el("div", { class: "row-actions" }, btn("Add a field", () => { o.fields.push({ l: "", v: "", at: "top" }); change(); }), btn("Add a section", () => { o.sections.push({ h: "", t: "", at: "below" }); change(); })),
  ];
}
const usable = () => [...st.programs.map((p) => ({ ...p, id: p.key, category: PROGRAMS })), ...st.items.filter((i) => i.active).map((i) => ({ ...i, price_cents: sell(i.price_cents) }))];
// One line's item list: grouped choices. Choosing copies name, detail and price onto the line.
function picker(line) {
  const groups = {}; for (const i of usable()) (groups[i.category] ||= []).push(i);
  const pick = el("select", { onchange: () => { const i = usable().find((x) => x.id === pick.value); if (!i) return; line.n = i.name; line.d = i.detail || ""; line.r = plain(i.price_cents); line.tx = !!i.taxable; if (i.key) line.k = i.key; else delete line.k; if (!parseFloat(line.q)) line.q = "1"; redraw(); } },
    el("option", { value: "" }, "Choose a saved item…"), Object.entries(groups).map(([g, list]) => el("optgroup", { label: g }, list.map((i) => el("option", { value: i.id }, `${i.name} · ${money(i.price_cents)}${i.per ? " " + i.per : ""}`)))));
  return el("label", { class: "field bl-w" }, "Saved items", pick);
}
// A line chosen from the website list is compared with the website each time it is shown. It is never changed
// silently, because a customer may already have this document.
function syncNote(line) {
  if (!line.k) return null;
  const p = st.programs.find((x) => x.key === line.k);
  if (!p) return el("p", { class: "hint" }, "This is no longer offered on your website.");
  const price = cents(line.r) !== p.price_cents, words = line.n !== p.name || (line.d || "") !== (p.detail || "");
  if (!price && !words) return null;
  return el("div", { class: "hint" }, price ? `Your website price is ${money(p.price_cents)}.` : "The wording on your website is different.",
    el("div", { class: "row-actions" }, btn("Update to match website", () => { line.n = p.name; line.d = p.detail || ""; line.r = plain(p.price_cents); redraw(); }, "small")));
}
function itemDialog(item, after) {
  const x = { name: item.name || "", detail: item.detail || "", category: item.category || "", price: item.price_cents == null ? "" : plain(item.price_cents), active: item.active !== false, taxable: !!item.taxable };
  const F = (k, label, a = {}) => { const { area, ...r } = a, i = el(area ? "textarea" : "input", r); i.value = x[k]; i.addEventListener("input", () => { x[k] = i.value; showBuilt(); }); return el("label", { class: "field bl-w", style: "margin-bottom:10px" }, label, i); };
  const on = el("input", { type: "checkbox", onchange: (e) => { x.active = e.target.checked; } }); on.checked = x.active;
  const tx = el("input", { type: "checkbox", onchange: (e) => { x.taxable = e.target.checked; } }); tx.checked = x.taxable;
  const err = el("p", { class: "bl-err", role: "alert" }), built = el("p", { class: "muted", "aria-live": "polite" });
  const showBuilt = () => { built.textContent = `Customers pay ${money(sell(cents(x.price)))} (${parseFloat(st.set.markup) || 0}% built in).`; }; showBuilt();
  const cats = [...new Set(["Merch", "Ranch store", ...st.items.map((i) => i.category)])].sort();
  const save = btn(item.id ? "Save item" : "Add item", async () => {
    if (!/\d/.test(x.price)) { err.textContent = "Enter a price."; return; }
    save.disabled = true;
    try { const r = await rpc("rrm_bo_billing_item_save", { p_id: item.id || null, p_name: x.name, p_detail: x.detail, p_category: x.category, p_price_cents: cents(x.price), p_active: x.active, p_taxable: x.taxable });
      const n = st.items.findIndex((i) => i.id === r.id); if (n < 0) st.items.push(r); else st.items[n] = r;
      st.items.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)); closeDialog(); notice(r.name + " saved to your items.", "success"); after(r);
    } catch (e) { err.textContent = e.message; } finally { save.disabled = false; }
  }, "primary");
  openDialog(el("h2", { id: "dialog-title" }, item.id ? "Edit item" : "Add a new item"), F("name", "Item name", { maxlength: "200" }), F("detail", "Detail shown under the name (optional)", { area: true, maxlength: "1000" }),
    F("category", "Category (pick one or type a new one)", { list: "bl-cats", maxlength: "80" }), el("datalist", { id: "bl-cats" }, cats.map((c) => el("option", { value: c }))), F("price", "Your price before the processing cost", DEC), built,
    el("label", { class: "bl-chk" }, tx, "Taxable when sales tax is turned on"),
    item.id ? el("label", { class: "bl-chk" }, on, "Show in the list on invoices and receipts") : null, err, el("div", { class: "row-actions" }, save, btn("Cancel", closeDialog)));
}
function itemsView() {
  const box = el("div", {}), q = el("input", { type: "search", placeholder: "Item name" });
  const cat = el("select", { onchange: () => { st.cat = cat.value; paint(); } }, [["", "All categories"], [PROGRAMS, PROGRAMS], ...[...new Set(st.items.map((i) => i.category))].map((c) => [c, c])].map(([v, t]) => el("option", { value: v, selected: v === st.cat }, t)));
  const paint = () => {
    const hit = (i) => i.name.toLowerCase().includes(q.value.trim().toLowerCase()), groups = {};
    for (const i of st.items) if (hit(i) && (!st.cat || st.cat === i.category)) (groups[i.category] ||= []).push(i);
    const progs = !st.cat || st.cat === PROGRAMS ? st.programs.filter(hit) : [];
    fill(box, progs.length ? group("items/" + PROGRAMS, PROGRAMS, progs.length, !!q.value || !!st.cat, el("p", { class: "muted" }, "These come straight from what you offer on your website: classes, field trips, picnics and pizza. Change them in the booking back office and they change here. Anything you stop offering leaves this list."), progs.map((i) => el("div", { class: "bl-item bl-box" }, el("span", {}, i.name, el("small", {}, i.detail || "")), el("span", {}, money(i.price_cents), el("small", {}, i.per || ""))))) : null,
      ...Object.entries(groups).map(([g, list]) => group("items/" + g, g, list.length, !!q.value || !!st.cat, list.map((i) => el("button", { class: "btn bl-item", type: "button", onclick: () => itemDialog(i, draw) }, el("span", {}, i.name + (i.active ? "" : " (hidden)"), el("small", {}, i.detail || "")), el("span", {}, money(sell(i.price_cents)), el("small", {}, sell(i.price_cents) === i.price_cents ? "Edit" : `${money(i.price_cents)} + ${parseFloat(st.set.markup)}%`)))))),
      !progs.length && !Object.keys(groups).length ? el("p", { class: "hint" }, "No items match.") : null);
  };
  q.addEventListener("input", paint); paint();
  const rate = field(st.set, "markup", "Processing cost built into prices, %", { ...DEC, set: true, after: paint });
  return [el("div", { class: "bl-f", style: "max-width:560px" }, rate), el("p", { class: "muted" }, "Added to every saved item below, so customers see one price. It never appears as a fee. Documents already saved keep their prices."),
    el("div", { class: "row-actions" }, btn("Add a new item", () => itemDialog({ category: st.cat === PROGRAMS ? "" : st.cat }, draw), "primary")), el("div", { class: "filters" }, el("label", { class: "field" }, "Search", q), el("label", { class: "field" }, "Category", cat)), box];
}
function docForm() {
  const d = st.d, R = d.kind === "receipt", live = [], upd = () => live.forEach((f) => f());
  const status = el("p", { class: "muted", "aria-live": "polite" });
  live.push(() => { const y = calc(d); status.className = "muted" + (y.bal < 0 ? " bl-err" : ""); status.textContent = y.bal < 0 ? `Payments exceed the total by ${money(-y.bal)}. For cash, enter the extra under "Cash tendered" instead.` : `Total ${money(y.total)} · Payments applied ${money(y.paid)} · Balance due ${money(y.bal)}`; });
  const pays = d.pays.map((p, n) => {
    const out = el("p", { class: "bl-chg", "aria-live": "polite" });
    if (p.cash) live.push(() => { const t = cents(p.tend), a = cents(p.amt), short = t && t < a; out.className = "bl-chg" + (short ? " bl-err" : ""); out.textContent = !t ? "Enter the cash tendered to calculate change." : short ? `Short by ${money(a - t)}. Lower the amount applied or add a second payment.` : "Change due: " + money(t - a); });
    const names = st.set.m.map((m) => m.n); if (!names.includes(p.m)) names.push(p.m);
    return el("div", { class: "bl-box" }, el("div", { class: "bl-f" },
      choose("Payment method", names.map((x) => [x, x]), p.m, (v) => { const m = st.set.m.find((q) => q.n === v); p.m = v; if (m) { p.cash = !!m.cash; p.rl = m.r; } p.tend = ""; p.ref = ""; redraw(); }),
      field(p, "date", "Payment date", { type: "date" }), field(p, "amt", "Amount applied", { ...DEC, after: upd }),
      p.cash ? field(p, "tend", "Cash tendered", { ...DEC, after: upd }) : field(p, "ref", p.rl || "Reference number")),
    p.cash ? out : null, el("div", { class: "row-actions" }, btn("Apply full balance", () => { p.amt = ""; p.amt = plain(Math.max(0, calc(d).bal)); redraw(); }, "small"), btn("Remove payment", () => { d.pays.splice(n, 1); redraw(); }, "small")));
  });
  const tax = el("input", { type: "checkbox", onchange: (e) => { d.tax = e.target.checked; touch(); paper(); } }); tax.checked = !!d.tax;
  const out = [
    el("h3", {}, "Customer and document"),
    el("div", { class: "bl-f" }, field(d, "to", "Customer name", { wide: true, maxlength: "200" }), field(d, "email", "Customer email (not printed)", { wide: true, type: "email", maxlength: "320" }), field(d, "contact", "Customer contact details to print (optional)", { wide: true, area: true }),
      field(d, "student", "Student first and last name (optional)", { wide: true, maxlength: "200" }), field(d, "period", "Service dates (optional)", { wide: true, maxlength: "200", placeholder: "Example: Jan 6 – Jan 27, 2027" }),
      field(d, "no", (R ? "Receipt" : "Invoice") + " number", { placeholder: "Assigned when saved", maxlength: "60" }), field(d, "date", R ? "Receipt date" : "Invoice date", { type: "date", after: () => { const was = d.taxRate; autoTax(d); if (d.taxRate !== was) { paper(); form(); } } }),
      R ? field(d, "forInv", "Applied to invoice (optional)", { wide: true }) : [field(d, "terms", "Payment terms"), field(d, "due", "Due date", { type: "date" })]),
    el("h3", {}, "Line items"),
    d.items.map((i, n) => el("div", { class: "bl-box" }, el("div", { class: "bl-f" }, picker(i), el("div", { class: "bl-w" }, syncNote(i)), field(i, "n", "Item", { wide: true }), field(i, "d", "Detail (optional)", { wide: true, area: true }), field(i, "q", "Quantity", { ...DEC, after: upd }), field(i, "r", "Unit price", { ...DEC, after: upd }), check("Taxable", i.tx, (v) => { i.tx = v; touch(); paper(); upd(); })),
      el("div", { class: "row-actions" }, btn("Save as a new item", () => itemDialog({ name: i.n, detail: i.d, price_cents: String(i.r).trim() ? cents(i.r) : null, taxable: i.tx }, (r) => { i.n = r.name; i.d = r.detail || ""; i.r = plain(sell(r.price_cents)); i.tx = r.taxable; delete i.k; redraw(); }), "small"),
        d.items.length > 1 ? btn("Remove line", () => { d.items.splice(n, 1); redraw(); }, "small") : null))),
    btn("Add line item", () => { d.items.push({ n: "", d: "", q: "1", r: "" }); redraw(); }),
    el("div", { class: "bl-f", style: "margin-top:12px" }, field(d, "disc", "Discount %", { ...DEC, after: upd }), field(d, "adj", "Adjustment (+ or -)", { ...DEC, after: upd }), field(d, "adjL", "Adjustment description", { wide: true })),
    el("h3", {}, "Sales tax"), el("div", { class: "bl-f" },
      choose("Tax location", [["", "No sales tax"], ...st.set.rates.map((r, n) => [String(n), `${r.n} (${r.r}%)${r.from ? " from " + fmt(r.from) : ""}`]), ["other", "Other location"]], d.taxPlace || d.taxRate ? String(st.set.rates.findIndex((r) => r.n === d.taxPlace && r.r === d.taxRate)).replace("-1", "other") : "",
        (v) => { const r = st.set.rates[v]; d.taxAuto = false; d.taxPlace = r ? r.n : v ? "Other location" : ""; d.taxRate = r ? r.r : v ? "0" : ""; redraw(); }),
      d.taxPlace || d.taxRate ? [field(d, "taxRate", "Tax rate %", { ...DEC, after: upd }), field(d, "taxPlace", "Location name printed on the document", { wide: true })] : null),
    d.taxRate && !d.items.some((i) => i.tx) ? el("p", { class: "muted" }, "No line is marked Taxable, so no tax is charged or printed.") : null,
    el("h3", {}, "Payments"), pays, btn("Record a payment", () => { d.pays.push(payment(d)); redraw(); }), status,
    el("h3", {}, "Your own fields and sections"), el("p", { class: "muted" }, "Add anything else this document needs. A field is a name and a value, like a student name. A section is a heading with text under it."),
    extrasEditor(d, redraw), d.fields.length || d.sections.length ? btn("Use these on every new document", () => { st.set.fields = d.fields.map((f) => ({ ...f, v: "" })); st.set.sections = copy(d.sections); saveSettings(); notice("New documents will start with these fields and sections. Field values start blank.", "success"); }) : null,
    el("h3", {}, "Memo and terms"), el("div", { class: "bl-f" }, field(d, "notes", "Memo", { wide: true, area: true }), field(d, "tc", "Terms and conditions", { wide: true, area: true }), el("label", { class: "bl-chk bl-w" }, tax, "Show the Tax ID on this document")),
  ];
  upd(); return out;
}
async function pickLogo(file) {
  if (!file) return;
  try {
    const b = await createImageBitmap(file), k = Math.min(1, 600 / Math.max(b.width, b.height)), c = document.createElement("canvas");
    c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext("2d").drawImage(b, 0, 0, c.width, c.height);
    st.set.logo = c.toDataURL("image/png"); saveSettings(); draw();
  } catch { notice("That picture could not be opened. Use a PNG, JPG or WebP file.", "error"); }
}
function brandForm() {
  const s = st.set, S = { set: true }, change = () => { saveSettings(); form(); paper(); };
  return [
    el("h3", {}, "Letterhead"), el("div", { class: "bl-f" }, field(s, "name", "Organization name", { ...S, wide: true }), field(s, "tag", "Tagline", { ...S, wide: true }), field(s, "contact", "Contact lines", { ...S, wide: true, area: true }), field(s, "tax", "Tax ID (hidden unless turned on for a document)", { ...S, wide: true }),
      el("label", { class: "field bl-w" }, "Replace the logo", el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", onchange: (e) => pickLogo(e.target.files[0]) })), field(s, "acc", "Main color", { ...S, type: "color" })),
    s.logo ? btn("Go back to the FFN logo", () => { s.logo = ""; saveSettings(); draw(); }) : null,
    el("h3", {}, "Payment methods"), s.m.map((m, n) => el("div", { class: "bl-box" }, el("div", { class: "bl-f" }, field(m, "n", "Name", S), m.cash ? el("p", { class: "muted" }, "Shows cash tendered and change due") : field(m, "r", "Reference label", S)), el("div", { class: "row-actions" }, btn("Remove", () => { s.m.splice(n, 1); change(); }, "small")))),
    el("div", { class: "row-actions" }, btn("Add a payment method", () => { s.m.push({ n: "New method", r: "Reference number" }); change(); }), s.m.some((m) => m.cash) ? null : btn("Add cash", () => { s.m.unshift({ n: "Cash", cash: true, r: "" }); change(); })),
    el("h3", {}, "Sales tax locations"), el("p", { class: "muted" }, "Add each place you sell, with its full rate. New documents use your home location and the rate in force on the document date. You can change it on any document. Only lines marked Taxable are taxed."),
    s.rates.map((r, n) => el("div", { class: "bl-box" }, el("div", { class: "bl-f" }, field(r, "n", "Location", S), field(r, "r", "Tax rate %", { ...S, ...DEC }), field(r, "from", "Starts on (optional)", { ...S, type: "date" }), (() => { const c = el("input", { type: "checkbox", onchange: (e) => { r.home = e.target.checked; saveSettings(); } }); c.checked = !!r.home; return el("label", { class: "bl-chk" }, c, "Use on new documents"); })()), el("div", { class: "row-actions" }, btn("Remove", () => { s.rates.splice(n, 1); change(); }, "small")))),
    btn("Add a location", () => { s.rates.push({ n: "", r: "", from: "", home: false }); change(); }),
    el("h3", {}, "Fields and sections on every new document"), extrasEditor(s, change, true),
    el("h3", {}, "Starting text for new documents"), el("div", { class: "bl-f" }, field(s.pre, "invoice", "Invoice numbers start with", S), field(s.pre, "receipt", "Receipt numbers start with", S), field(s, "notes", "Memo", { ...S, wide: true, area: true }), field(s, "tc", "Invoice terms and conditions", { ...S, wide: true, area: true })),
    el("h3", {}, "Every label"), el("div", { class: "bl-f" }, Object.keys(LABELS).map((k) => field(s.lab, k, LABELS[k], S))),
    btn("Reset labels to standard accounting terms", () => { s.lab = { ...LABELS }; change(); }),
  ];
}
function form() { const f = $("bl-form"); if (f) fill(f, ...(st.view === "brand" ? brandForm() : docForm()).flat(9)); }

// ---- Actions and layout ---------------------------------------------------------
function voidDoc() {
  const d = st.d, why = el("textarea", { maxlength: "500", required: true });
  openDialog(el("h2", { id: "dialog-title" }, "Void " + d.no + "?"), el("p", { class: "muted" }, "Voiding keeps the document on file, marked Void, with your reason. You can restore it later."), el("label", { class: "field" }, "Reason", why),
    el("div", { class: "row-actions" }, btn("Void document", async () => { try { const r = await rpc("rrm_bo_billing_void", { p_id: d.id, p_reason: why.value }); closeDialog(); putRow(r); show(fromRow(r)); notice(r.number + " is void.", "success"); } catch (e) { closeDialog(); notice(e.message, "error"); } }, "danger"), btn("Cancel", closeDialog)));
}
function emailDoc() {
  const d = st.d, x = calc(d), s = st.set, inv = d.kind === "invoice", first = (d.to || "").trim().split(/\s+/)[0];
  const to = el("input", { type: "email", maxlength: "320" }), sub = el("input", { type: "text", maxlength: "200" }), msg = el("textarea", { maxlength: "2000" }), err = el("p", { class: "bl-err", role: "alert" });
  to.value = d.email || ""; sub.value = `${s.lab[d.kind]} ${d.no} from ${s.name}`;
  msg.value = inv ? `Hello ${first},\n\nYour invoice is below. The balance due is ${money(x.bal)}${d.due ? ", due " + fmt(d.due) : ""}.` : `Hello ${first},\n\nThank you. Your receipt for ${money(x.paid)} is below.`;
  const sendId = crypto.randomUUID(), replyTo = (s.contact.match(/[^\s@]+@[^\s@]+\.[^\s@]+/) || [""])[0];
  const go = btn("Send email", async () => {
    err.textContent = ""; if (!to.checkValidity() || !to.value.trim()) { err.textContent = "Enter the customer's email address."; return; }
    go.disabled = true; go.textContent = "Sending…";
    try {
      const { data, error } = await supabase.functions.invoke("billing-email", { body: { id: d.id, to: to.value.trim(), subject: sub.value, replyTo, sendId, html: emailHtml(d, s, x, statusOf(d, x)[0], msg.value, { money, fmt, cents, lineTotal }) } });
      if (data?.document) { putRow(data.document); st.d.emails = data.document.emails || []; }
      if (error || data?.error) throw new Error(data?.error || "The email service could not be reached. Check your connection and try again.");
      closeDialog(); draw(); notice(`${d.no} emailed to ${to.value.trim()}.`, "success");
    } catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = "Send email"; }
  }, "primary");
  const F = (label, i) => el("label", { class: "field", style: "margin-bottom:10px" }, label, i);
  openDialog(el("h2", { id: "dialog-title" }, "Email " + d.no), F("To", to), F("Subject", sub), F("Message above the " + (inv ? "invoice" : "receipt"), msg),
    el("p", { class: "muted" }, "The full document is in the email." + (replyTo ? ` Replies go to ${replyTo}.` : "") + (s.logo ? " Your replacement logo cannot be shown in emails, so the email goes without a logo." : "")), err,
    el("div", { class: "row-actions" }, go, btn("Cancel", closeDialog)));
}
async function restoreDoc() { try { const r = await rpc("rrm_bo_billing_restore", { p_id: st.d.id }); putRow(r); show(fromRow(r)); notice(r.number + " restored.", "success"); } catch (e) { notice(e.message, "error"); } }
function printDoc() { const t = document.title; document.title = st.d.no + " " + st.d.to; window.print(); document.title = t; }
function list() {
  const box = el("div", {}), q = el("input", { type: "search", placeholder: "Name, number or payment method" });
  const paint = () => {
    const rows = st.rows.filter((r) => [r.number, r.customer, ...r.data.pays.flatMap((p) => [p.m, p.ref])].join(" ").toLowerCase().includes(q.value.trim().toLowerCase()));
    const place = (r) => (r.voided_at ? "Void" : calc(r.data).bal > 0 ? "Waiting for payment" : "Paid, " + (r.doc_date ? new Date(r.doc_date + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : "no date"));
    const line = (r) => { const x = calc(r.data);
      return el("button", { class: "btn bl-item", type: "button", onclick: () => show(fromRow(r)) }, el("span", {}, r.number + (r.voided_at ? " (void)" : ""), el("small", {}, [r.customer, fmt(r.doc_date), [...new Set(r.data.pays.map((p) => p.m))].join(" + ")].filter(Boolean).join(" · "))), el("span", {}, money(x.total), el("small", {}, r.voided_at ? "Void" : x.bal > 0 ? money(x.bal) + " due" : "Paid in full"))); };
    const rank = (k) => (k === "Waiting for payment" ? 0 : k === "Void" ? 2 : 1);
    fill(box, ...(rows.length ? groupBy(rows, place).sort((a, b) => rank(a[0]) - rank(b[0])).map(([k, list], i) => group("billing/" + k, k, list.length, i === 0 || !!q.value, ...list.map(line)))
      : [el("p", { class: "hint" }, st.rows.length ? "No documents match." : "No documents yet. Start with New receipt or New invoice.")]));
  };
  q.addEventListener("input", paint); paint();
  return [el("div", { class: "filters" }, el("label", { class: "field" }, "Search", q)), box];
}
function draw() {
  const d = st.d, v = st.view;
  if (v === "brand" && !d) st.d = blank("receipt");
  const c = st.d, head = [el("h2", {}, "Invoices and receipts"),
    el("p", { class: "muted no-print" }, "Private records. Only the owner account can see this. Zoho Books stays the official books, so record each sale there too."),
    el("div", { class: "row-actions no-print" }, btn("New receipt", () => create("receipt"), "primary"), btn("New invoice", () => create("invoice"), "primary"),
      v !== "list" ? btn("All documents", () => guard(() => { st.view = "list"; st.d = null; draw(); })) : null, v !== "items" ? btn("Items and prices", () => guard(() => { st.view = "items"; st.d = null; draw(); })) : null, v !== "brand" ? btn("Branding and wording", () => guard(() => { st.view = "brand"; st.d = st.d || blank("receipt"); draw(); })) : null)];
  head[0].classList.add("no-print");
  if (v === "list") return fill($("panel-billing"), ...head, ...list());
  if (v === "items") return fill($("panel-billing"), ...head, ...itemsView());
  const saved = !!c.id, acts = v === "brand" ? [] : c.voided ? [btn("Restore", restoreDoc), btn("Print or save PDF", printDoc)] : [
    el("button", { class: "btn primary", id: "bl-save", type: "button", onclick: saveDoc }, "Save"),
    btn("Print or save PDF", async () => { if ((st.dirty || !st.d.id) && !(await saveDoc())) return; printDoc(); }),
    btn("Email", async () => { if ((st.dirty || !st.d.id) && !(await saveDoc())) return; emailDoc(); }),
    saved && c.kind === "invoice" ? btn("Create receipt from this invoice", () => duplicate("receipt", true)) : null, saved ? btn("Duplicate", () => duplicate(c.kind)) : null, saved ? btn("Void", () => guard(voidDoc), "danger") : null];
  const f = el("div", { class: "bl-form", id: "bl-form" });
  fill($("panel-billing"), ...head, el("div", { class: "row-actions no-print" }, acts, el("span", { class: "muted", id: "bl-say", role: "status" }, st.dirty ? "Not saved yet." : "")),
    v !== "brand" && c.emails?.length ? el("p", { class: "muted small no-print" }, "Emailed: " + c.emails.map((e) => `${e.to}, ${new Date(e.at).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })}${e.status === "sent" ? "" : " (not sent)"}`).join(" · ")) : null,
    el("div", { class: "bl-cols" }, c.voided && v !== "brand" ? el("div", { class: "bl-form hint" }, "This document is void. Reason: " + c.reason) : f,
      el("div", {}, el("article", { class: "bl-paper", id: "bl-paper" }), el("p", { class: "muted small no-print" }, "Click any heading or label on the document to reword it. New wording applies to every document."))));
  form(); paper();
}
