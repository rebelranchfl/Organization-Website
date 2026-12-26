// AI-Agent: Claude Code (Claude Opus 5.6) · 2026-12-26
// Creation Station families: signed copy by email, cancel, remove a child, report a page,
// close an account, and the daily job that removes a family's things 30 days after they leave.
// verify_jwt is off because buyers report pages without an account and the daily job has no user.
// Each action checks its own caller: signed-in user, admin role, or the Vault cron secret.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  clean, escapeHtml, json, loadSettings, sendEmail, serviceClient, SITE_URL, underRateLimit, corsHeaders,
} from "../_shared/booking.ts";
import { paypalEnvironment, paypalRequest } from "../_shared/paypal.ts";

type Admin = ReturnType<typeof serviceClient>;

const PRIVATE_BUCKET = "creation-station-private";
const PUBLIC_BUCKET = "creation-station-studio-public";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS: Record<string, string> = {
  child_information: "Shows a child's personal information",
  not_allowed: "Shows something that is not allowed",
  copyright: "Uses someone else's work",
  other: "Something else",
};
// Prices printed on creation-station-membership.html and creation-station-live-classes.html.
const PAGE_PRICES: Record<string, number> = {
  young_creator_family: 9.99,
  creator_website: 19.99,
  club: 49.99,
  club_studio_bundle: 54.99,
  club_all_access_bundle: 59.99,
};

class Refusal extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const page = (inner: string) =>
  `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;color:#271b31;max-width:600px">${inner}<p style="color:#594b61;font-size:13px;margin-top:28px">Creation Station, a program of Rebel Ranch Ministries. Questions: <a href="${SITE_URL}/contact.html">contact us</a>.</p></div>`;

const day = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "long" }).format(new Date(iso));

const must = <T>(result: { data: T; error: { message: string } | null }): T => {
  if (result.error) throw new Error(result.error.message);
  return result.data;
};

async function signedInUser(admin: Admin, req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  if (!data.user) throw new Refusal("Please sign in first.", 401);
  return data.user;
}

async function requireAdmin(admin: Admin, userId: string) {
  const rows = must(await admin.from("user_roles").select("role").eq("user_id", userId).eq("role", "admin"));
  if (!rows?.length) throw new Refusal("Only an administrator can do this.", 403);
}

/** Removes every file under a folder. Throws if any part fails, so the records stay and it can be tried again. */
async function removeFolder(admin: Admin, bucket: string, folder: string): Promise<number> {
  let removed = 0;
  for (;;) {
    const entries = must(await admin.storage.from(bucket).list(folder, { limit: 100 })) ?? [];
    const files = entries.filter((e) => e.id).map((e) => `${folder}/${e.name}`);
    const folders = entries.filter((e) => !e.id);
    for (const sub of folders) removed += await removeFolder(admin, bucket, `${folder}/${sub.name}`);
    if (files.length) {
      must(await admin.storage.from(bucket).remove(files));
      removed += files.length;
    }
    if (entries.length < 100) return removed;
  }
}

interface Membership {
  id: string;
  membership_status: string;
  provider_subscription_id: string | null;
  next_billing_at: string | null;
  ends_at: string | null;
  cancel_requested_at: string | null;
}

/** Stops PayPal billing. Access lasts to the end of the month already paid for. Returns that date, or null when nothing was running. */
async function stopBilling(admin: Admin, userId: string, reason: string): Promise<string | null> {
  const environment = paypalEnvironment();
  const rows = must(
    await admin.from("memberships")
      .select("id,membership_status,provider_subscription_id,next_billing_at,ends_at,cancel_requested_at")
      .eq("user_id", userId).eq("program_code", "creation_station").eq("payment_environment", environment)
      .not("provider_subscription_id", "is", null)
      .in("membership_status", ["active", "past_due", "suspended"]),
  ) as Membership[];
  let through: string | null = null;
  for (const m of rows) {
    const path = `/v1/billing/subscriptions/${m.provider_subscription_id}`;
    const subscription = await paypalRequest(path);
    let endsAt = m.ends_at;
    if (["ACTIVE", "SUSPENDED", "APPROVED", "APPROVAL_PENDING"].includes(subscription.status)) {
      await paypalRequest(`${path}/cancel`, { method: "POST", body: JSON.stringify({ reason: reason.slice(0, 127) }) });
      if (m.membership_status === "active") {
        endsAt = subscription.billing_info?.next_billing_time ?? m.next_billing_at ?? m.ends_at ?? new Date().toISOString();
      }
    }
    // PayPal's own notice sets the same fields; writing them here means the member sees it right away.
    must(
      await admin.from("memberships").update({
        cancel_requested_at: m.cancel_requested_at ?? new Date().toISOString(),
        ends_at: endsAt ?? new Date().toISOString(),
      }).eq("id", m.id),
    );
    through = endsAt ?? new Date().toISOString();
  }
  return through;
}

async function agreementCopy(admin: Admin, req: Request) {
  const user = await signedInUser(admin, req);
  const row = must(
    await admin.from("creation_agreement_signatures")
      .select("signer_name,signer_email,relationship,version,signed_text,signed_at")
      .eq("user_id", user.id).order("signed_at", { ascending: false }).limit(1).maybeSingle(),
  );
  if (!row) throw new Refusal("There is no signed agreement on this account yet.", 404);
  if (!(await underRateLimit(admin, req, "creation_copy", 5, 60))) throw new Refusal("Please wait a little before asking for another copy.", 429);
  const sent = await sendEmail(admin, {
    bookingId: null,
    type: "creation_agreement_copy",
    to: row.signer_email,
    subject: "Your signed Creation Station agreement",
    html: page(
      `<h2>Your signed agreement</h2><p>Signed by <strong>${escapeHtml(row.signer_name)}</strong> on ${day(row.signed_at)} (version ${row.version}). Please keep this email.</p><p>If you did not sign this, contact us right away.</p><hr><div>${
        escapeHtml(row.signed_text).replace(/\n/g, "<br>")
      }</div>`,
    ),
  });
  return { sent };
}

async function cancelMembership(admin: Admin, req: Request) {
  const user = await signedInUser(admin, req);
  const through = await stopBilling(admin, user.id, "Canceled by the member on the Creation Station account page");
  if (!through) throw new Refusal("There is no paid membership to cancel on this account.", 404);
  if (user.email) {
    await sendEmail(admin, {
      bookingId: null,
      type: "creation_canceled",
      to: user.email,
      subject: "Your Creation Station membership is canceled",
      html: page(
        `<h2>Your membership is canceled</h2><p>PayPal will not charge you again. You can keep using Creation Station through <strong>${day(through)}</strong>.</p><p>After that day your Studio page goes offline. Your projects, photos and creator profiles are deleted 30 days later. If you rejoin before then, everything will still be there.</p>`,
      ),
    });
  }
  return { access_through: through };
}

async function deleteChild(admin: Admin, req: Request, creatorId: string) {
  const user = await signedInUser(admin, req);
  if (!UUID.test(creatorId)) throw new Refusal("Choose a creator to delete.");
  const creator = must(
    await admin.from("creator_profiles").select("id").eq("id", creatorId).eq("owner_user_id", user.id).maybeSingle(),
  );
  if (!creator) throw new Refusal("That creator is not on your account.", 404);
  const pages = must(await admin.from("creator_website_requests").select("id").eq("creator_id", creatorId)) ?? [];
  const projects = must(await admin.from("creator_projects").select("id").eq("creator_id", creatorId)) ?? [];
  await removeFolder(admin, PRIVATE_BUCKET, `${user.id}/${creatorId}`);
  for (const p of pages) await removeFolder(admin, PUBLIC_BUCKET, `${user.id}/${p.id}`);
  const subjects = [...pages, ...projects].map((x) => x.id);
  if (subjects.length) must(await admin.from("creation_activity").delete().eq("owner_user_id", user.id).in("subject_id", subjects));
  must(await admin.from("creator_profiles").delete().eq("id", creatorId).eq("owner_user_id", user.id));
  return { deleted: true };
}

async function reportPage(admin: Admin, req: Request, body: Record<string, unknown>) {
  const pageId = clean(body.website_request_id, 36);
  const reason = clean(body.reason, 40);
  if (!UUID.test(pageId) || !REASONS[reason]) throw new Refusal("Choose what is wrong with the page.");
  if (!(await underRateLimit(admin, req, "creation_report", 5, 60))) throw new Refusal("Please wait a little before sending another report.", 429);
  const studio = must(
    await admin.from("creator_website_requests").select("id,brand_name,public_slug").eq("id", pageId).maybeSingle(),
  );
  if (!studio) throw new Refusal("That page was not found.", 404);
  const details = clean(body.details, 1000);
  must(await admin.from("creation_page_reports").insert({ website_request_id: pageId, reason, details: details || null }));
  const settings = await loadSettings(admin);
  await sendEmail(admin, {
    bookingId: null,
    type: "creation_page_report",
    to: settings.notification_email,
    subject: `Creation Station page reported: ${clean(studio.brand_name, 80)}`,
    html: page(
      `<h2>A Studio page was reported</h2><p><strong>${escapeHtml(studio.brand_name)}</strong><br>${REASONS[reason]}</p>${
        details ? `<p>${escapeHtml(details)}</p>` : ""
      }<p><a href="${SITE_URL}/creation-station-studio.html?studio=${encodeURIComponent(studio.public_slug ?? "")}">Look at the page</a></p><p><a href="${SITE_URL}/creation-station-dashboard.html#admin">Open the reports list</a> to close the account or mark this handled.</p>`,
    ),
  });
  return { received: true };
}

async function closeFamily(admin: Admin, req: Request, pageId: string) {
  const user = await signedInUser(admin, req);
  await requireAdmin(admin, user.id);
  if (!UUID.test(pageId)) throw new Refusal("Choose a page.");
  const studio = must(await admin.from("creator_website_requests").select("owner_user_id").eq("id", pageId).maybeSingle());
  if (!studio) throw new Refusal("That page was not found.", 404);
  const owner = studio.owner_user_id as string;
  const roles = must(await admin.from("user_roles").select("role").eq("user_id", owner).eq("role", "admin"));
  if (roles?.length) throw new Refusal("An administrator's account cannot be closed here.");
  // Closing comes first: the page is offline and the account locked even if PayPal does not answer.
  must(await admin.from("creation_closed_accounts").upsert({ user_id: owner, reason: "Broke the Creation Station rules", closed_by: user.id }));
  const pages = must(await admin.from("creator_website_requests").select("id").eq("owner_user_id", owner)) ?? [];
  must(await admin.from("creation_page_reports").update({ status: "handled" }).in("website_request_id", pages.map((p) => p.id)));
  let billingStopped = true;
  try {
    await stopBilling(admin, owner, "Closed by Rebel Ranch Ministries");
  } catch (error) {
    console.error(error);
    billingStopped = false;
  }
  const { data } = await admin.auth.admin.getUserById(owner);
  if (data.user?.email) {
    await sendEmail(admin, {
      bookingId: null,
      type: "creation_closed",
      to: data.user.email,
      subject: "Your Creation Station account is closed",
      html: page(
        `<h2>Your account is closed</h2><p>Something on your Studio page broke the rules you agreed to. The page is offline and your membership has ended.${
          billingStopped ? " PayPal will not charge you again." : ""
        } This account cannot rejoin Creation Station.</p>`,
      ),
    });
  }
  return { closed: true, billing_stopped: billingStopped };
}

/** Adult maker profiles tied to a Rebel Ranch Local shop stay, because that shop is a separate free account. */
async function deleteFamily(admin: Admin, userId: string) {
  await stopBilling(admin, userId, "Membership ended").catch((e) => console.error(e));
  await removeFolder(admin, PRIVATE_BUCKET, userId);
  await removeFolder(admin, PUBLIC_BUCKET, userId);
  const creators = must(await admin.from("creator_profiles").select("id,creator_type").eq("owner_user_id", userId)) ?? [];
  const ids = creators.map((c) => c.id);
  if (ids.length) {
    const kept = must(await admin.from("seller_creator_affiliations").select("creator_id").in("creator_id", ids)) ?? [];
    const keep = new Set(kept.map((k) => k.creator_id));
    const remove = creators.filter((c) => c.creator_type === "child" || !keep.has(c.id)).map((c) => c.id);
    must(await admin.from("creator_website_requests").delete().in("creator_id", ids));
    must(await admin.from("creator_projects").delete().in("creator_id", ids));
    must(await admin.from("creator_portfolios").delete().in("creator_id", ids));
    must(await admin.from("creator_companions").delete().in("creator_id", ids));
    if (remove.length) must(await admin.from("creator_profiles").delete().in("id", remove));
  }
  must(await admin.from("creation_activity").delete().eq("owner_user_id", userId));
  must(await admin.from("households").delete().eq("owner_user_id", userId));
}

async function checkPrices(admin: Admin) {
  const plans = must(
    await admin.from("payment_plan_mappings").select("offer_code,provider_plan_id")
      .eq("payment_provider", "paypal").eq("payment_environment", paypalEnvironment())
      .eq("program_code", "creation_station").eq("is_active", true),
  ) ?? [];
  return await Promise.all(plans.filter((p) => PAGE_PRICES[p.offer_code]).map(async (p) => {
    try {
      const plan = await paypalRequest(`/v1/billing/plans/${p.provider_plan_id}`);
      const regular = (plan.billing_cycles ?? []).find((c: { tenure_type: string }) => c.tenure_type === "REGULAR");
      const price = Number(regular?.pricing_scheme?.fixed_price?.value);
      const every = `${regular?.frequency?.interval_count ?? ""} ${regular?.frequency?.interval_unit ?? ""}`.trim();
      return {
        offer: p.offer_code, page_price: PAGE_PRICES[p.offer_code], paypal_price: price, every, status: plan.status,
        ok: plan.status === "ACTIVE" && price === PAGE_PRICES[p.offer_code] && every === "1 MONTH",
      };
    } catch (error) {
      return { offer: p.offer_code, ok: false, error: String((error as Error).message).slice(0, 200) };
    }
  }));
}

async function webhookEvents(): Promise<string[]> {
  const id = Deno.env.get("PAYPAL_WEBHOOK_ID");
  if (!id) return [];
  const hook = await paypalRequest(`/v1/notifications/webhooks/${id}`);
  return (hook.event_types ?? []).map((e: { name: string }) => e.name);
}

async function daily(admin: Admin, req: Request) {
  const { data: ok } = await admin.rpc("booking_verify_cron_secret", { p_secret: req.headers.get("x-booking-cron-secret") ?? "" });
  if (ok !== true) throw new Refusal("Unauthorized", 401);
  const due = (must(await admin.rpc("creation_station_cleanup_due")) ?? []) as { user_id: string; ended_at: string; step: string }[];
  const result = { warned: 0, deleted: 0, failed: 0 };
  for (const family of due) {
    try {
      const { data } = await admin.auth.admin.getUserById(family.user_id);
      const email = data.user?.email;
      if (family.step === "warn") {
        const earliest = Math.max(Date.parse(family.ended_at) + 30 * 86_400_000, Date.now() + 6 * 86_400_000);
        const sent = !email || await sendEmail(admin, {
          bookingId: null,
          type: "creation_deletion_warning",
          to: email,
          subject: "Your Creation Station things will be deleted soon",
          html: page(
            `<h2>We are about to delete your Creation Station things</h2><p>Your membership ended on ${day(family.ended_at)}. On or after <strong>${
              day(new Date(earliest).toISOString())
            }</strong> we will delete your creator profiles, projects, photos and Studio page for good.</p><p>To keep them, <a href="${SITE_URL}/creation-station-membership.html#join">rejoin before then</a>. To get a copy first, contact us. If you are done, you do not need to do anything.</p>`,
          ),
        });
        if (!sent) throw new Error("Warning email was not sent.");
        must(await admin.from("creation_family_cleanup").upsert({ user_id: family.user_id, ended_at: family.ended_at, warned_at: new Date().toISOString() }));
        result.warned++;
      } else {
        await deleteFamily(admin, family.user_id);
        must(
          await admin.from("creation_family_cleanup").update({ deleted_at: new Date().toISOString() })
            .eq("user_id", family.user_id).eq("ended_at", family.ended_at),
        );
        result.deleted++;
      }
    } catch (error) {
      console.error(error);
      result.failed++;
    }
  }
  const prices = await checkPrices(admin).catch((e) => [{ ok: false, error: String(e) }]);
  const events = await webhookEvents().catch((e) => [`error: ${String(e).slice(0, 200)}`]);
  if (result.failed || prices.some((p) => !p.ok)) {
    const settings = await loadSettings(admin);
    await sendEmail(admin, {
      bookingId: null,
      type: "creation_daily_problem",
      to: settings.notification_email,
      subject: "Creation Station needs a look",
      html: page(
        `<h2>The daily Creation Station check found a problem</h2>${
          result.failed ? `<p>${result.failed} family cleanup step(s) did not finish. They will be tried again tomorrow.</p>` : ""
        }${prices.some((p) => !p.ok) ? "<p>A PayPal plan does not match the price or terms on the membership page, or PayPal did not answer.</p>" : ""}`,
      ),
    });
  }
  return { ...result, prices, webhook_events: events };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed." }, 405);
  const admin = serviceClient();
  try {
    const body = await req.json().catch(() => ({}));
    switch (body.action) {
      case "daily": return json(req, await daily(admin, req));
      case "agreement_copy": return json(req, await agreementCopy(admin, req));
      case "cancel_membership": return json(req, await cancelMembership(admin, req));
      case "delete_child": return json(req, await deleteChild(admin, req, clean(body.creator_id, 36)));
      case "report_page": return json(req, await reportPage(admin, req, body));
      case "close_family": return json(req, await closeFamily(admin, req, clean(body.website_request_id, 36)));
      default: return json(req, { error: "Unknown request." }, 400);
    }
  } catch (error) {
    if (error instanceof Refusal) return json(req, { error: error.message }, error.status);
    console.error(error);
    return json(req, { error: "Something went wrong on our side. Please try again, or contact us." }, 500);
  }
});
