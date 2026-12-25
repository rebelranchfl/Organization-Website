// AI-Agent: Claude Code (Claude Opus 5.5)
// Session: Custom booking system build for rebelranchministries.org (2026-09-24)
// Called hourly by pg_cron (job "booking-reminders-hourly"). Authenticates the call with a
// shared secret stored only in Supabase Vault. Claims due reminders atomically
// (reminder_sent_at is set in the same statement), so no booking is reminded twice. If
// Resend rejects a send, reminder_sent_at is cleared so the next hourly run retries it.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  serviceClient, loadEmailContext, visitorReminderEmail, visitorUnpaidCancelledEmail, ownerEmail, sendEmail,
  visitorPaymentWarningEmail, ownerPaymentWarningEmail, ownerAlertEmail, loadSettings,
} from "../_shared/booking.ts";

const plain = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return plain({ error: "Method not allowed" }, 405);
  const admin = serviceClient();
  const secret = req.headers.get("x-booking-cron-secret") ?? "";
  const { data: ok } = await admin.rpc("booking_verify_cron_secret", { p_secret: secret });
  if (ok !== true) return plain({ error: "Unauthorized" }, 401);

  // Warn before cancelling (2026-12-24). The owner is told first: if that email cannot be sent the
  // warning is withdrawn and tried again next hour, and booking_cancel_unpaid leaves the booking alone.
  let warned = 0;
  const { data: warnings, error: warnErr } = await admin.rpc("booking_claim_payment_warnings");
  if (warnErr) console.error(warnErr);
  for (const w of (warnings ?? []) as { id: string; cancels_at: string }[]) {
    try {
      const ctx = await loadEmailContext(admin, w.id);
      const told = await sendEmail(admin, {
        bookingId: w.id, type: "owner_payment_warning", to: ctx.settings.notification_email, ...ownerPaymentWarningEmail(ctx, w.cancels_at),
      });
      if (!told) throw new Error("Owner payment warning did not send");
      await sendEmail(admin, { bookingId: w.id, type: "payment_warning", to: ctx.booking.email, ...visitorPaymentWarningEmail(ctx, w.cancels_at) });
      warned++;
    } catch (e) {
      console.error(e);
      await admin.from("booking_bookings").update({ payment_warning_sent_at: null }).eq("id", w.id);
    }
  }

  // Owner-approved 2026-09-25: unpaid bookings of payment-required types cancel themselves
  // after the owner's deadline (booking_settings.unpaid_cancel_hours). Runs before reminders
  // so a cancelled booking never gets a reminder.
  let autoCancelled = 0;
  const { data: unpaid, error: unpaidErr } = await admin.rpc("booking_cancel_unpaid");
  if (unpaidErr) console.error(unpaidErr);
  for (const b of (unpaid ?? []) as { id: string }[]) {
    try {
      const ctx = await loadEmailContext(admin, b.id);
      await Promise.all([
        sendEmail(admin, { bookingId: b.id, type: "cancellation_unpaid", to: ctx.booking.email, ...visitorUnpaidCancelledEmail(ctx) }),
        sendEmail(admin, {
          bookingId: b.id, type: "owner_cancelled", to: ctx.settings.notification_email,
          ...ownerEmail(ctx, "cancelled", { cancelledBy: "Automatic — not marked paid in time" }),
        }),
      ]);
      autoCancelled++;
    } catch (e) {
      console.error(e);
    }
  }

  const { data: due, error } = await admin.rpc("booking_claim_due_reminders");
  if (error) {
    console.error(error);
    return plain({ error: "Could not load reminders" }, 500);
  }
  let sent = 0;
  let failed = 0;
  for (const b of (due ?? []) as { id: string }[]) {
    try {
      const ctx = await loadEmailContext(admin, b.id);
      const ok = await sendEmail(admin, { bookingId: b.id, type: "reminder", to: ctx.booking.email, ...visitorReminderEmail(ctx, null) });
      if (ok) {
        sent++;
      } else {
        failed++;
        await admin.from("booking_bookings").update({ reminder_sent_at: null }).eq("id", b.id);
      }
    } catch (e) {
      console.error(e);
      failed++;
      await admin.from("booking_bookings").update({ reminder_sent_at: null }).eq("id", b.id);
    }
  }

  // Everything new that is waiting on the owner, in one email.
  let alerts = 0;
  const { data: waiting, error: alertErr } = await admin.rpc("owner_alerts_claim");
  if (alertErr) console.error(alertErr);
  const items = (waiting ?? []) as { alert_key: string; headline: string; detail: string; link: string }[];
  if (items.length) {
    let ok = false;
    try {
      const settings = await loadSettings(admin);
      ok = await sendEmail(admin, { bookingId: null, type: "owner_alert", to: settings.notification_email, ...ownerAlertEmail(items) });
    } catch (e) {
      console.error(e);
    }
    if (ok) alerts = items.length;
    else await admin.rpc("owner_alerts_release", { p_keys: items.map((a) => a.alert_key) });
  }
  return plain({ ok: true, warned, auto_cancelled: autoCancelled, claimed: (due ?? []).length, sent, failed, alerts });
});
