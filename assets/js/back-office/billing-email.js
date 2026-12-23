// Email version of an invoice or receipt (tables and inline styles, because email apps ignore most CSS).
// AI-Agent: Claude (claude-opus-5-6) · Session: Zoho receipts and back office invoices (2026-12-23)
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const br = (v) => esc(v).replace(/\n/g, "<br>");
const LOGO = "https://rebelranchministries.org/assets/brand/Faith%20Family%20Nature%20Church/ffn-church-logo.png";

// d: document, s: settings, x: totals, status: label key, u: { money, fmt, cents, lineTotal }
export function emailHtml(d, s, x, status, message, { money, fmt, cents, lineTotal }) {
  const R = d.kind === "receipt", L = s.lab, acc = /^#[0-9a-f]{6}$/i.test(s.acc) ? s.acc : "#24382b";
  const row = (a, b, strong) => `<tr><td style="padding:3px 12px 3px 0;${strong ? "font-weight:bold" : ""}">${esc(a)}</td><td align="right" style="padding:3px 0;${strong ? "font-weight:bold" : ""}">${esc(b)}</td></tr>`;
  const table = (rows) => (rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px">${rows}</table>` : "");
  const extra = (at) => d.fields.filter((f) => f.at === at && f.v).map((f) => row(f.l, f.v)).join("");
  const sec = (h, t) => `<div style="margin:18px 0">${h ? `<div style="font:bold 16px Georgia,serif;color:${acc}">${esc(h)}</div>` : ""}<div>${br(t)}</div></div>`;
  const secs = (at) => d.sections.filter((f) => f.at === at && (f.h || f.t)).map((f) => sec(f.h, f.t)).join("");
  const th = (t, r) => `<th align="${r ? "right" : "left"}" style="background:${acc};color:#ffffff;padding:8px;font-size:14px">${esc(t)}</th>`;
  const td = (h, r) => `<td align="${r ? "right" : "left"}" valign="top" style="padding:8px;border-bottom:1px solid #ddd8c9">${h}</td>`;
  const pays = d.pays.map((p) => {
    const t = cents(p.tend), a = cents(p.amt);
    return row(p.m + (p.date ? ", " + fmt(p.date) : ""), money(a), true) + (p.cash ? (t && t >= a ? row(L.tendered, money(t)) + row(L.change, money(t - a), true) : "") : p.ref ? row(p.rl || "Reference number", p.ref) : "");
  }).join("") + extra("pay");
  return `<!doctype html><html><body style="margin:0;padding:16px;background:#eeeae0;font:15px/1.5 Arial,Helvetica,sans-serif;color:#22281f">
<div style="max-width:640px;margin:0 auto">${message ? `<div style="padding:0 4px 16px">${br(message)}</div>` : ""}
<div style="background:#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f1e8;border-bottom:3px solid ${acc}"><tr>
${s.logo ? "" : `<td width="110" style="padding:16px 0 16px 20px"><img src="${LOGO}" width="100" height="100" alt="${esc(s.name)} logo" style="display:block"></td>`}
<td style="padding:16px 20px"><div style="font:bold 19px Georgia,serif;color:${acc}">${esc(s.name)}</div><div style="font:14px Georgia,serif;color:#6b5f42">${esc(s.tag)}</div><div style="font-size:14px;margin-top:6px">${br(s.contact)}${d.tax ? `<br>${esc(L.tax)}: ${esc(s.tax)}` : ""}</div></td></tr></table>
<div style="padding:22px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td valign="top" style="font:28px Georgia,serif;color:${acc}">${esc(L[d.kind])}</td><td align="right"><div style="font-size:14px;color:#676d63">${esc(R ? L.received : L.bal)}</div><div style="font-size:24px;font-weight:bold;color:${acc}">${money(R ? x.paid : x.bal)}</div><div style="font-weight:bold">${esc(L[status])}</div></td></tr></table>
<div style="margin:16px 0"><div style="font-size:14px;color:#676d63">${esc(R ? L.receivedFrom : L.billTo)}</div><b>${esc(d.to)}</b>${d.contact ? `<br>${br(d.contact)}` : ""}${table(extra("cust"))}</div>
${table(row(R ? L.recNo : L.invNo, d.no) + row(R ? L.recDate : L.invDate, fmt(d.date)) + (!R && d.terms ? row(L.terms, d.terms) : "") + (!R && d.due ? row(L.dueDate, fmt(d.due)) : "") + (d.forInv ? row(L.forInv, d.forInv) : "") + extra("top"))}
${secs("above")}<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;border-collapse:collapse;font-size:15px"><tr>${th(L.item)}${th(L.qty, 1)}${th(L.rate, 1)}${th(L.amount, 1)}</tr>
${d.items.map((i) => `<tr>${td(esc(i.n) + (i.d ? `<div style="font-size:13px;color:#676d63">${br(i.d)}</div>` : ""))}${td(esc(i.q), 1)}${td(money(cents(i.r)), 1)}${td(money(lineTotal(i)), 1)}</tr>`).join("")}</table>
<div style="margin-top:12px">${table((x.dis || x.adj || x.tax ? row(L.sub, money(x.sub)) : "") + (x.dis ? row(`${L.disc} (${d.disc}%)`, "-" + money(x.dis)) : "") + (x.adj ? row(d.adjL, money(x.adj)) : "") + (x.rate ? row(`${L.salesTax} (${x.rate}%${d.taxPlace ? ", " + d.taxPlace : ""})`, money(x.tax)) : "") + row(L.total, money(x.total)) + (x.paid ? row(L.paid, "-" + money(x.paid)) : "") + row(L.bal, money(x.bal), true) + extra("tot"))}</div>
${pays ? `<div style="margin-top:20px;border:1px solid #d5cdb6;padding:12px"><div style="font:bold 16px Georgia,serif;color:${acc}">${esc(L.pay)}</div>${table(pays)}</div>` : ""}
${secs("below")}${d.notes ? sec(L.notes, d.notes) : ""}${d.tc ? sec(L.tc, d.tc) : ""}${secs("end")}</div></div></div></body></html>`;
}
