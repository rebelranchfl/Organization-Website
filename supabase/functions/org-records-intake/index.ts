// AI-Agent: Claude (claude-opus-5-5)
// Session: Business Org — FFN governing documents and org records (2026-12-19)
// Lets agents upload a document into the private `org-records` Inbox, or download one record to read it,
// without ever holding a storage key. The agent first gets a one-time pass from the database
// (rrm_operations.agent_records_pass, callable only through an agent's database connection), then calls:
//
//   Upload:  POST multipart/form-data  fields: pass, file, title (optional)   -> JSON of the new Inbox record
//   Read:    POST application/json     {"pass": "..."}                        -> the file's bytes
//
// The pass works once and expires after 15 minutes; it decides which of the two actions is allowed.
// No browser CORS headers are sent: this door is for agents' servers, not web pages.
// Procedure: docs/rrm-back-office/org-records-agent-procedure.md

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const BUCKET = "org-records";
const MAX_BYTES = 26214400; // 25 MB, same as the bucket limit
const ALLOWED = new Set([
  "application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/plain",
]);
const BY_EXT: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  heic: "image/heic", heif: "image/heif", txt: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

// The file's first bytes must match its type, so an error page or other mislabeled file is refused
// (added 2026-12-19 after a Sunbiz 403 page was accepted as a "PDF").
function contentMatches(mime: string, b: Uint8Array): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (mime === "application/pdf") return ascii(0, 5) === "%PDF-";
  if (mime === "image/png") return b[0] === 0x89 && ascii(1, 4) === "PNG";
  if (mime === "image/jpeg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === "image/webp") return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
  if (mime === "image/heic" || mime === "image/heif") return ascii(4, 8) === "ftyp";
  if (mime.startsWith("application/vnd.openxmlformats")) return b[0] === 0x50 && b[1] === 0x4b; // ZIP ("PK")
  if (mime === "text/plain") return !b.slice(0, 4096).includes(0) && !/^\s*<(!doctype|html)/i.test(ascii(0, 64));
  return false;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const safeName = (n: string) =>
  (n.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_").slice(-120)) || "file";

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const type = req.headers.get("content-type") || "";

  try {
    if (type.startsWith("multipart/form-data")) {
      const form = await req.formData();
      const pass = String(form.get("pass") || "");
      const file = form.get("file");
      if (!(file instanceof File)) return json({ error: "Send the document in a form field named file" }, 400);
      if (file.size === 0 || file.size > MAX_BYTES) return json({ error: "File must be between 1 byte and 25 MB" }, 400);
      const ext = (file.name.split(".").pop() || "").toLowerCase();
      const mime = ALLOWED.has(file.type) ? file.type : BY_EXT[ext];
      if (!mime || !ALLOWED.has(mime)) return json({ error: "File type not allowed (PDF, photo, Word, Excel or text only)" }, 400);
      if (!contentMatches(mime, new Uint8Array(await file.slice(0, 4096).arrayBuffer()))) {
        return json({ error: `The file's contents are not a real ${mime} (it may be an error page). Nothing was stored.` }, 400);
      }

      const { data: grant, error: passErr } = await admin.rpc("org_records_redeem_pass", { p_pass: pass });
      if (passErr) return json({ error: passErr.message }, 403);
      if (grant.purpose !== "upload") return json({ error: "This pass is for reading, not uploading" }, 403);

      const path = `records/${crypto.randomUUID()}/${safeName(file.name)}`;
      const up = await admin.storage.from(BUCKET).upload(path, file, { contentType: mime, upsert: false });
      if (up.error) return json({ error: "Upload failed: " + up.error.message }, 500);

      const title = String(form.get("title") || "").trim() || file.name.replace(/\.[^.]+$/, "");
      const { data: rec, error: regErr } = await admin.rpc("org_records_intake_register", {
        p_storage_path: path, p_agent: grant.agent, p_title: title.slice(0, 200), p_original_filename: file.name,
      });
      if (regErr) return json({ error: "Stored but not listed: " + regErr.message, storage_path: path }, 500);
      return json({ ok: true, record: rec });
    }

    const body = await req.json().catch(() => ({}));
    const { data: grant, error: passErr } = await admin.rpc("org_records_redeem_pass", { p_pass: String(body.pass || "") });
    if (passErr) return json({ error: passErr.message }, 403);
    if (grant.purpose !== "read") return json({ error: "This pass is for uploading; send the file as multipart/form-data" }, 403);
    const dl = await admin.storage.from(BUCKET).download(grant.storage_path);
    if (dl.error || !dl.data) return json({ error: "File not found in storage" }, 404);
    return new Response(dl.data, {
      headers: {
        "Content-Type": grant.mime_type || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeName(grant.filename || "document")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
