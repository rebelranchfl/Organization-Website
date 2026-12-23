// AI-Agent: Claude (claude-opus-5-6) · Session: Zoho receipts and back office invoices (2026-12-23)
// Emails one saved invoice or receipt from the back office to one customer, through Resend.
//   POST { id, to, subject, html, replyTo, sendId } with the owner's sign-in.
// The rrm_bo_billing_email_* database functions run as the caller and refuse anyone but the owner.
// Every attempt is recorded on the document. sendId stops a double-click from sending twice.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// State-registered name (Sunbiz N26000005298); quoted because it contains a comma.
const FROM = '"Faith Family & Nature Church, Inc." <noreply@rebelranchministries.org>';
const SITE = "https://rebelranchministries.org";
const ORIGINS = new Set([SITE, "https://www.rebelranchministries.org"]);
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  const headers = {
    "Access-Control-Allow-Origin": ORIGINS.has(origin) ? origin : SITE,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json", Vary: "Origin",
  };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "Not allowed" }, 405);
  try {
    const b = await req.json();
    const to = String(b.to ?? "").trim(), subject = String(b.subject ?? "").replace(/[\r\n]+/g, " ").trim();
    const replyTo = String(b.replyTo ?? "").trim(), html = String(b.html ?? "");
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false },
    });
    const check = await db.rpc("rrm_bo_billing_email_check", { p_id: b.id });
    if (check.error) return reply({ error: check.error.message });
    if (!EMAIL.test(to) || to.length > 320) return reply({ error: "Enter one valid email address." });
    if (!subject || subject.length > 200) return reply({ error: "Enter a subject of 200 characters or fewer." });
    if (!html || html.length > 200000) return reply({ error: "This document is too long to email." });
    if (!/^[0-9a-f-]{36}$/i.test(String(b.sendId ?? ""))) return reply({ error: "Reload the page and try again." });
    const key = Deno.env.get("RESEND_API_KEY");
    if (!key) return reply({ error: "Email is not set up on the server." });

    let failed = "";
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `billing-${b.sendId}` },
        body: JSON.stringify({ from: FROM, to: [to], subject, html, ...(EMAIL.test(replyTo) ? { reply_to: replyTo } : {}) }),
      });
      if (!r.ok) failed = `${r.status} ${(await r.text()).slice(0, 400)}`;
    } catch (e) { failed = String(e).slice(0, 400); }
    const log = await db.rpc("rrm_bo_billing_email_log", { p_id: b.id, p_to: to, p_status: failed ? "failed" : "sent", p_error: failed || null });
    if (failed) { console.error("billing-email", failed); return reply({ error: "The email service did not accept this message. It was not sent.", document: log.data }); }
    return reply({ ok: true, document: log.data, logged: !log.error });
  } catch (e) {
    console.error(e);
    return reply({ error: "Something went wrong. Check the document's email history before sending again." }, 500);
  }
});
