// AI-Agent: Claude Code (Claude Opus 5.6)
// Runs the creation-station-family function against an in-memory stand-in for the database,
// file storage, PayPal and email. Nothing real is contacted.
// Run: deno test --allow-env --allow-net supabase/functions/tests/creation-station-family.test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";

type Row = Record<string, unknown>;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PARENT = uid(1), ADMIN = uid(2), OTHER = uid(3), CHILD = uid(11), ADULT = uid(12), SHOP_ADULT = uid(13), PAGE = uid(21), PROJECT = uid(31);

let db: Record<string, Row[]>, files: Record<string, string[]>, mail: Row[], paypal: string[], subscriptionStatus: string, failStorage: boolean, due: Row[];

function reset() {
  db = {
    user_roles: [{ user_id: ADMIN, role: "admin" }],
    memberships: [{ id: uid(41), user_id: PARENT, program_code: "creation_station", payment_environment: "live", provider_subscription_id: "I-TEST", membership_status: "active", next_billing_at: null, ends_at: null, cancel_requested_at: null }],
    creation_agreement_signatures: [{ user_id: PARENT, signer_name: "Pat <b>Doe</b>", signer_email: "pat@example.com", relationship: "parent", version: 1, signed_text: "Rule one\nText", signed_at: "2026-12-26T15:00:00Z" }],
    creator_profiles: [
      { id: CHILD, owner_user_id: PARENT, creator_type: "child" },
      { id: ADULT, owner_user_id: PARENT, creator_type: "adult" },
      { id: SHOP_ADULT, owner_user_id: PARENT, creator_type: "adult" },
      { id: uid(14), owner_user_id: OTHER, creator_type: "child" },
    ],
    creator_website_requests: [{ id: PAGE, creator_id: CHILD, owner_user_id: PARENT, brand_name: "Bead Shop", public_slug: "bead-shop" }],
    creator_projects: [{ id: PROJECT, creator_id: CHILD }],
    creator_portfolios: [], creator_companions: [],
    creation_activity: [{ owner_user_id: PARENT, subject_id: PROJECT }, { owner_user_id: PARENT, subject_id: uid(99) }],
    households: [{ owner_user_id: PARENT }],
    seller_creator_affiliations: [{ creator_id: SHOP_ADULT }],
    creation_page_reports: [], creation_closed_accounts: [], creation_family_cleanup: [],
    booking_settings: [{ id: true, notification_email: "owner@example.com" }],
    booking_rate_limits: [], booking_email_log: [],
    payment_plan_mappings: [
      { offer_code: "young_creator_family", provider_plan_id: "P-OK", payment_provider: "paypal", payment_environment: "live", program_code: "creation_station", is_active: true },
      { offer_code: "creator_website", provider_plan_id: "P-BAD", payment_provider: "paypal", payment_environment: "live", program_code: "creation_station", is_active: true },
    ],
  };
  files = {
    "creation-station-private": [`${PARENT}/${CHILD}/${PROJECT}/a.jpg`, `${PARENT}/${ADULT}/x/b.jpg`, `${OTHER}/c/d.jpg`],
    "creation-station-studio-public": [`${PARENT}/${PAGE}/p.jpg`, `${OTHER}/q/r.jpg`],
  };
  mail = []; paypal = []; subscriptionStatus = "ACTIVE"; failStorage = false; due = [];
}

const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function matches(row: Row, params: URLSearchParams) {
  for (const [key, value] of params) {
    if (["select", "order", "limit", "on_conflict", "columns"].includes(key)) continue;
    const cell = row[key];
    if (value.startsWith("eq.")) { if (String(cell) !== value.slice(3)) return false; }
    else if (value.startsWith("in.")) { if (!value.slice(4, -1).split(",").map((v) => v.replace(/"/g, "")).includes(String(cell))) return false; }
    else if (value === "not.is.null") { if (cell == null) return false; }
    else if (value.startsWith("gte.")) continue; // every test row is recent
    else if (value.startsWith("lt.")) return false;
    else throw new Error(`Unhandled filter ${key}=${value}`);
  }
  return true;
}

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  const isJson = (req.headers.get("Content-Type") ?? "").includes("json");
  const body = isJson && !["GET", "HEAD"].includes(req.method) ? JSON.parse((await req.text()) || "null") : null;
  if (url.host === "api.resend.com") { mail.push(body); return reply({ id: "x" }); }
  if (url.host === "api-m.paypal.com") {
    if (url.pathname.endsWith("/token")) return reply({ access_token: "t" });
    paypal.push(`${req.method} ${url.pathname}`);
    if (url.pathname.endsWith("/cancel")) { subscriptionStatus = "CANCELLED"; return reply(null, 204); }
    if (url.pathname.includes("/subscriptions/")) return reply({ status: subscriptionStatus, billing_info: { next_billing_time: "2027-01-20T10:00:00Z" } });
    if (url.pathname.includes("/plans/")) return reply({ status: "ACTIVE", billing_cycles: [{ tenure_type: "REGULAR", frequency: { interval_unit: "MONTH", interval_count: 1 }, pricing_scheme: { fixed_price: { value: url.pathname.endsWith("P-OK") ? "9.99" : "25.00" } } }] });
    return reply({ event_types: [{ name: "BILLING.SUBSCRIPTION.CANCELLED" }] });
  }
  if (url.pathname === "/auth/v1/user") {
    const id = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    return [PARENT, ADMIN, OTHER].includes(id) ? reply({ id, email: `${id.slice(-1)}@example.com` }) : reply({ msg: "bad" }, 401);
  }
  if (url.pathname.startsWith("/auth/v1/admin/users/")) return reply({ id: url.pathname.split("/").pop(), email: "pat@example.com" });
  if (url.pathname.startsWith("/storage/v1/object/list/")) {
    if (failStorage) return reply({ message: "storage down" }, 500);
    const bucket = url.pathname.split("/").pop()!, prefix = `${body.prefix}/`;
    const names = new Map<string, boolean>();
    for (const f of files[bucket]) if (f.startsWith(prefix)) { const [head, ...rest] = f.slice(prefix.length).split("/"); names.set(head, rest.length === 0); }
    return reply([...names].map(([name, isFile]) => ({ name, id: isFile ? "id" : null })));
  }
  if (url.pathname.startsWith("/storage/v1/object/")) {
    const bucket = url.pathname.split("/").pop()!;
    files[bucket] = files[bucket].filter((f) => !body.prefixes.includes(f));
    return reply([]);
  }
  if (url.pathname.endsWith("/rpc/booking_verify_cron_secret")) return reply(body.p_secret === "good");
  if (url.pathname.endsWith("/rpc/creation_station_cleanup_due")) return reply(due);
  const table = url.pathname.replace("/rest/v1/", "");
  if (!db[table]) throw new Error(`Unhandled request ${req.method} ${url}`);
  const hit = db[table].filter((r) => matches(r, url.searchParams));
  if (req.method === "POST") { db[table].push(...(Array.isArray(body) ? body : [body])); return reply(null, 201); }
  if (req.method === "PATCH") { hit.forEach((r) => Object.assign(r, body)); return reply(null, 204); }
  if (req.method === "DELETE") { db[table] = db[table].filter((r) => !hit.includes(r)); return reply(null, 204); }
  const one = (req.headers.get("Accept") ?? "").includes("pgrst.object");
  if (one) return hit.length === 1 ? reply(hit[0]) : reply({ code: "PGRST116", message: "none", details: `The result contains ${hit.length} rows` }, 406);
  return new Response(req.method === "HEAD" ? null : JSON.stringify(hit), { headers: { "Content-Type": "application/json", "Content-Range": `0-0/${hit.length}` } });
};

for (const [k, v] of Object.entries({ SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "service", RESEND_API_KEY: "r", PAYPAL_ENVIRONMENT: "live", PAYPAL_CLIENT_ID: "a", PAYPAL_CLIENT_SECRET: "b", PAYPAL_WEBHOOK_ID: "w", SITE_URL: "https://rebelranchministries.org" })) Deno.env.set(k, v);

let handler!: (req: Request) => Promise<Response>;
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (h: typeof handler) => { handler = h; };
await import("../creation-station-family/index.ts");

async function call(body: Row, as?: string, headers: Record<string, string> = {}) {
  const res = await handler(new Request("https://db.test/functions/v1/creation-station-family", { method: "POST", headers: { ...(as ? { Authorization: `Bearer ${as}` } : {}), ...headers }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}
const test = (name: string, fn: () => Promise<void>) => Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn: async () => { reset(); await fn(); } });

test("strangers cannot cancel, delete, get a copy, close an account or run the daily job", async () => {
  for (const action of ["cancel_membership", "delete_child", "agreement_copy", "close_family", "daily"]) assertEquals((await call({ action })).status, 401);
  assertEquals((await call({ action: "daily" }, ADMIN)).status, 401);
  assertEquals((await call({ action: "nope" })).status, 400);
});

test("signed copy goes to the signer with their name made safe", async () => {
  assertEquals((await call({ action: "agreement_copy" }, PARENT)).body, { sent: true });
  assertEquals(mail[0].to, ["pat@example.com"]);
  assert(String(mail[0].html).includes("&lt;b&gt;Doe") && !String(mail[0].html).includes("<b>Doe"));
  assertEquals((await call({ action: "agreement_copy" }, OTHER)).status, 404);
});

test("cancel stops PayPal and keeps access to the end of the paid month", async () => {
  const r = await call({ action: "cancel_membership" }, PARENT);
  assertEquals(r.body, { access_through: "2027-01-20T10:00:00Z" });
  assert(paypal.includes("POST /v1/billing/subscriptions/I-TEST/cancel"));
  assertEquals(db.memberships[0].ends_at, "2027-01-20T10:00:00Z");
  assert(db.memberships[0].cancel_requested_at);
  assertEquals((await call({ action: "cancel_membership" }, OTHER)).status, 404);
});

test("a subscription PayPal already canceled is not canceled twice", async () => {
  subscriptionStatus = "CANCELLED";
  db.memberships[0].ends_at = "2027-01-05T00:00:00Z";
  assertEquals((await call({ action: "cancel_membership" }, PARENT)).body.access_through, "2027-01-05T00:00:00Z");
  assert(!paypal.some((p) => p.endsWith("/cancel")));
});

test("deleting a child removes that child's files and records only", async () => {
  assertEquals((await call({ action: "delete_child", creator_id: CHILD }, OTHER)).status, 404);
  assertEquals((await call({ action: "delete_child", creator_id: CHILD }, PARENT)).status, 200);
  assertEquals(db.creator_profiles.map((c) => c.id), [ADULT, SHOP_ADULT, uid(14)]);
  assertEquals(files["creation-station-private"], [`${PARENT}/${ADULT}/x/b.jpg`, `${OTHER}/c/d.jpg`]);
  assertEquals(files["creation-station-studio-public"], [`${OTHER}/q/r.jpg`]);
  assertEquals(db.creation_activity.length, 1);
});

test("when files cannot be removed the child's records stay so it can be tried again", async () => {
  failStorage = true;
  assertEquals((await call({ action: "delete_child", creator_id: CHILD }, PARENT)).status, 500);
  assertEquals(db.creator_profiles.length, 4);
});

test("anyone can report a page, the owner is emailed, and floods are stopped", async () => {
  assertEquals((await call({ action: "report_page", website_request_id: PAGE, reason: "bad" })).status, 400);
  assertEquals((await call({ action: "report_page", website_request_id: uid(77), reason: "other" })).status, 404);
  assertEquals((await call({ action: "report_page", website_request_id: PAGE, reason: "child_information", details: "<script>x</script>" })).status, 200);
  assertEquals(mail[0].to, ["owner@example.com"]);
  assert(!String(mail[0].html).includes("<script>"));
  for (let i = 0; i < 6; i++) await call({ action: "report_page", website_request_id: PAGE, reason: "other" });
  assertEquals((await call({ action: "report_page", website_request_id: PAGE, reason: "other" })).status, 429);
});

test("only an administrator can close an account", async () => {
  assertEquals((await call({ action: "close_family", website_request_id: PAGE }, PARENT)).status, 403);
  assertEquals((await call({ action: "close_family", website_request_id: PAGE }, ADMIN)).body, { closed: true, billing_stopped: true });
  assertEquals(db.creation_closed_accounts[0].user_id, PARENT);
  assert(paypal.some((p) => p.endsWith("/cancel")));
});

test("daily job warns, deletes, keeps shop profiles, leaves other families alone, and flags a wrong price", async () => {
  due = [{ user_id: PARENT, ended_at: "2026-12-01T00:00:00Z", step: "warn" }];
  let r = await call({ action: "daily" }, undefined, { "x-booking-cron-secret": "good" });
  assertEquals([r.body.warned, r.body.deleted, r.body.failed], [1, 0, 0]);
  assertEquals(mail[0].to, ["pat@example.com"]);
  assertEquals(db.creator_profiles.length, 4);
  assertEquals(r.body.prices.map((p: Row) => p.ok), [true, false]);
  due = [{ user_id: PARENT, ended_at: "2026-12-01T00:00:00Z", step: "delete" }];
  r = await call({ action: "daily" }, undefined, { "x-booking-cron-secret": "good" });
  assertEquals(r.body.deleted, 1);
  assertEquals(db.creator_profiles.map((c) => c.id), [SHOP_ADULT, uid(14)]);
  assertEquals(files["creation-station-private"], [`${OTHER}/c/d.jpg`]);
  assertEquals(files["creation-station-studio-public"], [`${OTHER}/q/r.jpg`]);
  assertEquals(db.households.length + db.creator_website_requests.length + db.creator_projects.length, 0);
});
