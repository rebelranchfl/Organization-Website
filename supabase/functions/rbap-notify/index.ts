// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Owner-approved 2026-12-10: automatic emails for Roots, Boots & Animal Poops requests.
// 2026-12-24: also Pig Adventures farm visits (kind "visit", Experiences page) with pig snack jars.
//
//   POST { requestId, event: "received" }  — called by the public page right after a request is saved.
//     Emails the family ("we received your request, your date is held") and the owner (details + link).
//     Sends at most once per request, and only within an hour of the request being made.
//   POST { requestId, event: "decision" }  — called by the back office after Confirm or Decline.
//     The caller must be an admin (checked with the caller's own login, so database security applies).
//     Emails the family "you're confirmed" (with location) or "we couldn't make that date work". Once only.
//
// Wording comes from rbap_copy (RBAP Page Wording). Delivery: Resend via the shared sendEmail helper,
// logged in booking_email_log with type rbap_*.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders, escapeHtml, formatWhen, json, sendEmail, serviceClient, SITE_URL } from "../_shared/booking.ts";

const PAGE = `${SITE_URL}/roots-boots-animal-poops.html`;
const VISIT_PAGE = `${SITE_URL}/experiences.html`;
const ADMIN_PAGE = `${SITE_URL}/booking-admin.html`;

const DEFAULTS: Record<string, string> = {
  email_location: "Location: 6159 SE 85th Loop, Trenton, FL 32693",
  email_payment: "Pay by PayPal or cash on the day.",
  email_signoff: "See you at the ranch! Rebel Ranch Ministries",
  email_received_subject: "We received your request (your date is held)",
  email_received_text: "Thank you, {name}! We received your request and your date is held for you while we confirm. We’ll email you shortly.",
  email_confirmed_subject: "You’re confirmed at Rebel Ranch Ministries",
  email_confirmed_text: "Great news, {name}! You’re confirmed. Here are your details:",
  email_declined_subject: "About your Rebel Ranch Ministries request",
  email_declined_text: "Thank you for your request, {name}. Unfortunately we can’t make the date below work. Please choose another date that suits you:",
};

// Pig Adventures (2026-12-24) is an RRM farm visit, so its emails carry its own name instead of the RBAP one.
const wrap = (inner: string, kind = "") =>
  `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;color:#1b2a1e;max-width:560px">` +
  `<p style="margin:0 0 18px;font-weight:bold;letter-spacing:.06em;color:#963318">${kind === "visit" ? "PIG ADVENTURES · REBEL RANCH" : "ROOTS, BOOTS &amp; ANIMAL POOPS · REBEL RANCH"}</p>${inner}</div>`;
const peopleLabel = (r: Record<string, unknown>) => (r.kind === "course" ? "Students" : "Guests");
// Pig snack jars (2026-12-24): bought at booking; refills are bought at the farm.
const snackLine = (r: Record<string, unknown>) => {
  const j = Number(r.snack_jars ?? 0);
  return j > 0 ? `<br>Pig snack jars: ${j}` : "";
};

const money = (cents: number | null) => (cents == null ? "" : "$" + (cents / 100).toFixed(cents % 100 ? 2 : 0));
// Pizza add-on (2026-12-10): shown when the family ordered pizza with a picnic.
const pizzaLine = (r: Record<string, unknown>) => {
  const c = Number(r.pizza_cheese ?? 0), p = Number(r.pizza_pepperoni ?? 0);
  return c + p > 0 ? `<br>Homemade pizza: ${c} cheese, ${p} pepperoni` : "";
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  try {
    const { requestId, event } = await req.json();
    if (typeof requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(requestId) || !["received", "decision"].includes(event)) {
      return json(req, { error: "bad request" }, 400);
    }
    const admin = serviceClient();

    const [{ data: settings }, { data: copyRows }] = await Promise.all([
      admin.from("booking_settings").select("notification_email, timezone").eq("id", true).maybeSingle(),
      admin.from("rbap_copy").select("key, value, hidden"),
    ]);
    const tz = settings?.timezone || "America/New_York";
    const copy = (key: string) => {
      const row = (copyRows ?? []).find((r: { key: string }) => r.key === key) as { value: string; hidden: boolean } | undefined;
      if (row?.hidden) return "";
      return row?.value?.trim() || DEFAULTS[key] || "";
    };
    const timesFor = async (ids: string[], onlyConfirmed: boolean) => {
      let q = admin.from("booking_bookings").select("start_at, end_at").in("id", ids?.length ? ids : ["00000000-0000-0000-0000-000000000000"]).order("start_at");
      if (onlyConfirmed) q = q.eq("status", "confirmed");
      const { data } = await q;
      return (data ?? []).map((b: { start_at: string; end_at: string }) => `<li>${escapeHtml(formatWhen(b.start_at, b.end_at, tz))}</li>`).join("");
    };
    const fill = (text: string, r: { name: string; email: string }) =>
      escapeHtml(text).replaceAll("{name}", escapeHtml(r.name)).replaceAll("{email}", escapeHtml(r.email));

    if (event === "received") {
      // Claim the "received" email: at most once, only for a fresh request.
      const { data: claimed } = await admin
        .from("rbap_requests")
        .update({ received_email_at: new Date().toISOString() })
        .eq("id", requestId)
        .is("received_email_at", null)
        .gte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString())
        .select("*")
        .maybeSingle();
      if (!claimed) return json(req, { ok: true, skipped: true });
      const r = claimed;
      const times = await timesFor(r.booking_ids as string[], true);
      const details = `<p><strong>${escapeHtml(r.offering_label)}</strong><br>${peopleLabel(r)}: ${r.party_size}` +
        (r.picnic_addon ? "<br>Picnic add-on after class: yes" : "") + pizzaLine(r) + snackLine(r) +
        (r.quoted_total_cents != null ? `<br>Total: ${money(r.quoted_total_cents)}` : "") + `</p><ul>${times}</ul>`;
      const family = await sendEmail(admin, {
        bookingId: null, type: "rbap_received", to: r.email,
        subject: copy("email_received_subject"),
        html: wrap(`<p>${fill(copy("email_received_text"), r)}</p>${details}<p>${escapeHtml(copy("email_payment"))}</p><p>${escapeHtml(copy("email_signoff"))}</p>`, r.kind),
      });
      let owner = false;
      if (settings?.notification_email) {
        owner = await sendEmail(admin, {
          bookingId: null, type: "rbap_owner_new_request", to: settings.notification_email,
          subject: `New ${r.kind === "visit" ? "" : "RBAP "}request: ${r.offering_label} — ${r.name}`,
          html: wrap(`<p><strong>New request (date is held)</strong></p><p>${escapeHtml(r.name)} · ${escapeHtml(r.email)}</p>${details}` +
            `<p><a href="${ADMIN_PAGE}">Review and confirm in the back office</a> (RBAP Requests tab)</p>`, r.kind),
        });
      }
      return json(req, { ok: true, family, owner });
    }

    // event === "decision": the caller must be an admin (rbap_requests is admin-only under RLS).
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false },
    });
    const { data: visible } = await userClient.from("rbap_requests").select("id").eq("id", requestId).maybeSingle();
    if (!visible) return json(req, { error: "not authorized" }, 403);

    const { data: claimed } = await admin
      .from("rbap_requests")
      .update({ decision_email_at: new Date().toISOString() })
      .eq("id", requestId)
      .is("decision_email_at", null)
      .in("status", ["confirmed", "declined"])
      .select("*")
      .maybeSingle();
    if (!claimed) return json(req, { ok: true, skipped: true });
    const r = claimed;

    if (r.status === "confirmed") {
      const times = await timesFor(r.booking_ids as string[], true);
      // PayPal link for what they booked (2026-12-11): picnic, workshop (1 session) or four-session course.
      let payKey = r.kind === "visit" ? "email_paypal_visit" : "email_paypal_picnic";
      if (r.kind === "course") {
        const { data: off } = await admin.from("rbap_offerings").select("sessions").eq("id", r.offering_id).maybeSingle();
        payKey = Number(off?.sessions ?? 1) > 1 ? "email_paypal_course" : "email_paypal_workshop";
      }
      const payUrl = copy(payKey);
      const payLine = /^https:\/\/\S+$/.test(payUrl) && copy("email_paypal_label")
        ? `<p>${escapeHtml(copy("email_paypal_label"))} <a href="${escapeHtml(payUrl)}">${escapeHtml(payUrl)}</a></p>` : "";
      const welcome = copy("email_member_welcome") ? `<p>${escapeHtml(copy("email_member_welcome"))}</p>` : "";
      const sent = await sendEmail(admin, {
        bookingId: null, type: "rbap_confirmed", to: r.email,
        subject: copy("email_confirmed_subject"),
        html: wrap(`<p>${fill(copy("email_confirmed_text"), r)}</p><p><strong>${escapeHtml(r.offering_label)}</strong><br>` +
          `${peopleLabel(r)}: ${r.party_size}${r.picnic_addon ? "<br>Picnic add-on after class: yes" : ""}${pizzaLine(r)}${snackLine(r)}` +
          `${r.quoted_total_cents != null ? `<br>Total: ${money(r.quoted_total_cents)}` : ""}</p><ul>${times}</ul>` +
          (copy("email_location") ? `<p>${escapeHtml(copy("email_location"))}</p>` : "") +
          `<p>${escapeHtml(copy("email_payment"))}</p>${payLine}${welcome}<p>${escapeHtml(copy("email_signoff"))}</p>`, r.kind),
      });
      return json(req, { ok: true, sent });
    }

    const times = await timesFor(r.booking_ids as string[], false);
    const sent = await sendEmail(admin, {
      bookingId: null, type: "rbap_declined", to: r.email,
      subject: copy("email_declined_subject"),
      html: wrap(`<p>${fill(copy("email_declined_text"), r)}</p><p><strong>${escapeHtml(r.offering_label)}</strong></p><ul>${times}</ul>` +
        `<p><a href="${r.kind === "visit" ? `${VISIT_PAGE}#book` : `${PAGE}${r.kind === "picnic" ? "#picnic" : "#classes"}`}">Choose another date</a></p><p>${escapeHtml(copy("email_signoff"))}</p>`, r.kind),
    });
    return json(req, { ok: true, sent });
  } catch (e) {
    console.error(e);
    return json(req, { error: "server error" }, 500);
  }
});
