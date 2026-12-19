-- RRM back office: organization records (EIN letters, articles, bylaws, resolutions, insurance, agreements).
-- AI-Agent: Claude (claude-opus-5-5) · Session: Business Org — FFN governing documents and org records (2026-12-19)
-- Owner direction 2026-12-19: a private place in the back office to upload organization documents, filed
-- automatically by agents, with full manual access and control for the owner.
--
-- Design:
--  * Private storage bucket `org-records`. Each file is stored once at a permanent path
--    records/<uuid>/<file name>. Files are never moved; "folders" are the `category` in the index table,
--    so filing or re-filing never risks losing a file.
--  * Index table rrm_operations.org_records (schema not exposed to the API). Every change is written to the
--    hash-chained audit history.
--  * Owner (admin) controls everything from back-office.html through public.rrm_bo_records_* functions,
--    which check private.is_admin() server-side. Storage policies also allow admins only.
--  * Agents file through rrm_operations.agent_file_record(...), which is NOT callable from the website
--    (execute revoked from anon/authenticated); agents run it through their database connection.

-- 1. Bucket ------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('org-records', 'org-records', false, 26214400,
  array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/plain'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists org_records_admin_select on storage.objects;
create policy org_records_admin_select on storage.objects for select to authenticated
  using (bucket_id = 'org-records' and (select private.is_admin()));
drop policy if exists org_records_admin_insert on storage.objects;
create policy org_records_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'org-records' and (select private.is_admin()) and name like 'records/%');
drop policy if exists org_records_admin_delete on storage.objects;
create policy org_records_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'org-records' and (select private.is_admin()));
-- No update policy: stored files are never overwritten. A corrected copy is a new upload.

-- 2. Index table ---------------------------------------------------------------
create table if not exists rrm_operations.org_records (
  id bigint generated always as identity primary key,
  storage_path text not null unique check (storage_path like 'records/%'),
  title text not null check (length(btrim(title)) between 1 and 200),
  category text not null default 'inbox' check (category in
    ('inbox','formation','irs','governance','banking','trusts','insurance','agreements','property','compliance','other')),
  entity_code text references rrm_operations.entities(code),
  status text not null default 'inbox' check (status in ('inbox','filed','needs_owner','archived')),
  doc_date date,
  summary text check (length(summary) <= 2000),
  original_location text check (length(original_location) <= 300),
  original_filename text,
  mime_type text,
  size_bytes bigint,
  sensitive_note text check (length(sensitive_note) <= 500),
  filed_by text,
  filed_at timestamptz,
  archived_reason text,
  uploaded_by_user uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint org_records_filed_has_category check (status <> 'filed' or category <> 'inbox'),
  constraint org_records_archived_has_reason check (status <> 'archived' or archived_reason is not null)
);
alter table rrm_operations.org_records enable row level security;
revoke all on rrm_operations.org_records from public, anon, authenticated;

create or replace function rrm_operations.org_records_touch()
returns trigger language plpgsql set search_path = '' as $$
begin NEW.updated_at := now(); return NEW; end $$;
drop trigger if exists org_records_touch on rrm_operations.org_records;
create trigger org_records_touch before update on rrm_operations.org_records
  for each row execute function rrm_operations.org_records_touch();
drop trigger if exists audit_change on rrm_operations.org_records;
create trigger audit_change after insert or update or delete on rrm_operations.org_records
  for each row execute function rrm_operations.audit_change();

-- 3. Shared helpers ------------------------------------------------------------
create or replace function rrm_operations.org_records_require_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then
    raise exception 'Only the owner can manage organization records';
  end if;
end $$;

create or replace function rrm_operations.org_record_json(r rrm_operations.org_records)
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(r) || jsonb_build_object('file_present',
    exists (select 1 from storage.objects o where o.bucket_id = 'org-records' and o.name = r.storage_path))
$$;

-- 4. Owner functions (back office) ----------------------------------------------
create or replace function public.rrm_bo_records_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform rrm_operations.org_records_require_admin();
  return jsonb_build_object(
    'records', coalesce((select jsonb_agg(rrm_operations.org_record_json(r) order by r.created_at desc)
                         from rrm_operations.org_records r), '[]'::jsonb),
    -- Files in the bucket that never got an index row (for example an upload that was interrupted).
    'unregistered', coalesce((select jsonb_agg(jsonb_build_object('storage_path', o.name, 'size_bytes',
                         (o.metadata->>'size')::bigint, 'mime_type', o.metadata->>'mimetype', 'uploaded_at', o.created_at)
                         order by o.created_at desc)
                       from storage.objects o
                       where o.bucket_id = 'org-records'
                         and not exists (select 1 from rrm_operations.org_records r where r.storage_path = o.name)), '[]'::jsonb),
    'entities', (select jsonb_agg(jsonb_build_object('code', e.code, 'name', e.name) order by e.code) from rrm_operations.entities e));
end $$;

create or replace function public.rrm_bo_records_register(
  p_storage_path text, p_title text, p_category text default 'inbox', p_entity_code text default null,
  p_doc_date date default null, p_summary text default null, p_original_location text default null,
  p_original_filename text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o storage.objects; r rrm_operations.org_records;
begin
  perform rrm_operations.org_records_require_admin();
  select * into o from storage.objects where bucket_id = 'org-records' and name = p_storage_path;
  if not found then raise exception 'That file is not in organization records storage'; end if;
  insert into rrm_operations.org_records (storage_path, title, category, entity_code, status, doc_date, summary,
      original_location, original_filename, mime_type, size_bytes, filed_by, filed_at, uploaded_by_user)
  values (p_storage_path, btrim(p_title), coalesce(p_category, 'inbox'), nullif(p_entity_code, ''),
      case when coalesce(p_category, 'inbox') = 'inbox' then 'inbox' else 'filed' end,
      p_doc_date, nullif(btrim(p_summary), ''), nullif(btrim(p_original_location), ''),
      coalesce(p_original_filename, regexp_replace(p_storage_path, '^.*/', '')),
      o.metadata->>'mimetype', (o.metadata->>'size')::bigint,
      case when coalesce(p_category, 'inbox') = 'inbox' then null else 'owner' end,
      case when coalesce(p_category, 'inbox') = 'inbox' then null else now() end,
      (select auth.uid()))
  returning * into r;
  return rrm_operations.org_record_json(r);
end $$;

create or replace function public.rrm_bo_records_update(
  p_id bigint, p_title text, p_category text, p_entity_code text, p_doc_date date,
  p_summary text, p_original_location text, p_sensitive_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r rrm_operations.org_records;
begin
  perform rrm_operations.org_records_require_admin();
  update rrm_operations.org_records set
    title = btrim(p_title), category = p_category, entity_code = nullif(p_entity_code, ''),
    doc_date = p_doc_date, summary = nullif(btrim(p_summary), ''),
    original_location = nullif(btrim(p_original_location), ''), sensitive_note = nullif(btrim(p_sensitive_note), ''),
    status = case when status = 'archived' then 'archived' when p_category = 'inbox' then 'inbox' else 'filed' end,
    filed_by = case when p_category = 'inbox' then filed_by else 'owner' end,
    filed_at = case when p_category = 'inbox' then filed_at else now() end
  where id = p_id returning * into r;
  if not found then raise exception 'Record not found'; end if;
  return rrm_operations.org_record_json(r);
end $$;

create or replace function public.rrm_bo_records_archive(p_id bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r rrm_operations.org_records;
begin
  perform rrm_operations.org_records_require_admin();
  if coalesce(btrim(p_reason), '') = '' then raise exception 'A reason is required to archive a record'; end if;
  update rrm_operations.org_records set status = 'archived', archived_reason = btrim(p_reason)
  where id = p_id returning * into r;
  if not found then raise exception 'Record not found'; end if;
  return rrm_operations.org_record_json(r);
end $$;

create or replace function public.rrm_bo_records_restore(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r rrm_operations.org_records;
begin
  perform rrm_operations.org_records_require_admin();
  update rrm_operations.org_records set archived_reason = null,
    status = case when category = 'inbox' then 'inbox' else 'filed' end
  where id = p_id and status = 'archived' returning * into r;
  if not found then raise exception 'Archived record not found'; end if;
  return rrm_operations.org_record_json(r);
end $$;

-- Permanent removal of the index row (the page then removes the stored file). Only for archived or
-- inbox records, so a filed record must be archived first. The audit history keeps the full row.
create or replace function public.rrm_bo_records_delete(p_id bigint, p_confirm_title text)
returns text language plpgsql security definer set search_path = '' as $$
declare r rrm_operations.org_records;
begin
  perform rrm_operations.org_records_require_admin();
  select * into r from rrm_operations.org_records where id = p_id;
  if not found then raise exception 'Record not found'; end if;
  if r.status not in ('archived', 'inbox') then raise exception 'Archive this record first, then delete it'; end if;
  if btrim(coalesce(p_confirm_title, '')) <> r.title then raise exception 'Type the record title exactly to confirm deletion'; end if;
  delete from rrm_operations.org_records where id = p_id;
  return r.storage_path;
end $$;

-- 5. Agent filing (not callable from the website) ----------------------------------
-- Agents run this through their database connection after reading the document. It never moves files.
create or replace function rrm_operations.agent_file_record(
  p_id bigint, p_agent text, p_title text, p_category text, p_entity_code text, p_doc_date date,
  p_summary text, p_original_location text default null, p_needs_owner boolean default false,
  p_sensitive_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r rrm_operations.org_records;
begin
  if coalesce(btrim(p_agent), '') = '' then raise exception 'p_agent (agent and session) is required'; end if;
  if p_category = 'inbox' then raise exception 'Choose a real category; inbox is not a filing location'; end if;
  if coalesce(btrim(p_summary), '') = '' then raise exception 'A summary of what the document is and proves is required'; end if;
  select * into r from rrm_operations.org_records where id = p_id for update;
  if not found then raise exception 'Record not found'; end if;
  if r.status = 'archived' then raise exception 'Archived records are not re-filed by agents'; end if;
  update rrm_operations.org_records set
    title = btrim(p_title), category = p_category, entity_code = nullif(p_entity_code, ''),
    doc_date = p_doc_date, summary = btrim(p_summary),
    original_location = coalesce(nullif(btrim(p_original_location), ''), original_location),
    sensitive_note = nullif(btrim(p_sensitive_note), ''),
    status = case when p_needs_owner or nullif(btrim(p_sensitive_note), '') is not null then 'needs_owner' else 'filed' end,
    filed_by = 'agent: ' || btrim(p_agent), filed_at = now()
  where id = p_id returning * into r;
  return rrm_operations.org_record_json(r);
end $$;

-- Agents also register files that were uploaded to storage without an index row.
create or replace function rrm_operations.agent_register_upload(p_storage_path text, p_agent text, p_title text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o storage.objects; r rrm_operations.org_records;
begin
  if coalesce(btrim(p_agent), '') = '' then raise exception 'p_agent (agent and session) is required'; end if;
  select * into o from storage.objects where bucket_id = 'org-records' and name = p_storage_path;
  if not found then raise exception 'That file is not in organization records storage'; end if;
  insert into rrm_operations.org_records (storage_path, title, original_filename, mime_type, size_bytes)
  values (p_storage_path, btrim(p_title), regexp_replace(p_storage_path, '^.*/', ''),
          o.metadata->>'mimetype', (o.metadata->>'size')::bigint)
  returning * into r;
  return rrm_operations.org_record_json(r);
end $$;

-- 6. Grants ----------------------------------------------------------------------
revoke all on function public.rrm_bo_records_list(), public.rrm_bo_records_register(text, text, text, text, date, text, text, text),
  public.rrm_bo_records_update(bigint, text, text, text, date, text, text, text), public.rrm_bo_records_archive(bigint, text),
  public.rrm_bo_records_restore(bigint), public.rrm_bo_records_delete(bigint, text) from public, anon;
grant execute on function public.rrm_bo_records_list(), public.rrm_bo_records_register(text, text, text, text, date, text, text, text),
  public.rrm_bo_records_update(bigint, text, text, text, date, text, text, text), public.rrm_bo_records_archive(bigint, text),
  public.rrm_bo_records_restore(bigint), public.rrm_bo_records_delete(bigint, text) to authenticated;
revoke all on function rrm_operations.agent_file_record(bigint, text, text, text, text, date, text, text, boolean, text),
  rrm_operations.agent_register_upload(text, text, text), rrm_operations.org_records_require_admin(),
  rrm_operations.org_record_json(rrm_operations.org_records), rrm_operations.org_records_touch()
  from public, anon, authenticated;
