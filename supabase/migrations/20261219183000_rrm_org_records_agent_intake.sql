-- RRM back office: one-time passes so agents can upload and read organization records without holding keys.
-- AI-Agent: Claude (claude-opus-5-5) · Session: Business Org — FFN governing documents and org records (2026-12-19)
-- Flow: an agent (through its database connection) calls rrm_operations.agent_records_pass(agent, purpose, record)
-- and receives a random pass that works once, for 15 minutes. It sends the pass with the file to the Edge
-- Function `org-records-intake`, which redeems the pass and does the storage work with its own server key.
-- Only the SHA-256 of each pass is stored. The website (anon/authenticated) cannot mint or redeem passes.

create table if not exists rrm_operations.org_record_passes (
  pass_hash text primary key,
  agent text not null check (length(btrim(agent)) > 0),
  purpose text not null check (purpose in ('upload', 'read')),
  record_id bigint references rrm_operations.org_records(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  used_at timestamptz,
  constraint org_record_passes_read_needs_record check (purpose <> 'read' or record_id is not null)
);
alter table rrm_operations.org_record_passes enable row level security;
revoke all on rrm_operations.org_record_passes from public, anon, authenticated;
drop trigger if exists audit_change on rrm_operations.org_record_passes;
create trigger audit_change after insert or update or delete on rrm_operations.org_record_passes
  for each row execute function rrm_operations.audit_change();

-- Agents call this through their database connection. Returns the pass once; it is never stored in readable form.
create or replace function rrm_operations.agent_records_pass(p_agent text, p_purpose text, p_record_id bigint default null)
returns text language plpgsql security definer set search_path = '' as $$
declare pass text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if coalesce(btrim(p_agent), '') = '' then raise exception 'p_agent (agent and session) is required'; end if;
  if p_purpose = 'read' and not exists (select 1 from rrm_operations.org_records r where r.id = p_record_id) then
    raise exception 'Record not found';
  end if;
  delete from rrm_operations.org_record_passes where expires_at < now() - interval '1 day';
  insert into rrm_operations.org_record_passes (pass_hash, agent, purpose, record_id)
  values (encode(extensions.digest(pass, 'sha256'), 'hex'), btrim(p_agent), p_purpose,
          case when p_purpose = 'read' then p_record_id end);
  return pass;
end $$;

-- Called only by the Edge Function (service role). Marks the pass used and says what it allows.
create or replace function public.org_records_redeem_pass(p_pass text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare x rrm_operations.org_record_passes; r rrm_operations.org_records;
begin
  update rrm_operations.org_record_passes set used_at = now()
  where pass_hash = encode(extensions.digest(coalesce(p_pass, ''), 'sha256'), 'hex')
    and used_at is null and expires_at > now()
  returning * into x;
  if not found then raise exception 'Pass is invalid, expired or already used'; end if;
  if x.purpose = 'read' then
    select * into r from rrm_operations.org_records where id = x.record_id;
    return jsonb_build_object('agent', x.agent, 'purpose', x.purpose, 'record_id', r.id,
                              'storage_path', r.storage_path, 'filename', r.original_filename, 'mime_type', r.mime_type);
  end if;
  return jsonb_build_object('agent', x.agent, 'purpose', x.purpose);
end $$;

-- Called only by the Edge Function after a successful upload: lists the new file in the Inbox.
create or replace function public.org_records_intake_register(p_storage_path text, p_agent text, p_title text, p_original_filename text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare res jsonb;
begin
  res := rrm_operations.agent_register_upload(p_storage_path, p_agent, p_title);
  update rrm_operations.org_records set original_filename = coalesce(nullif(p_original_filename, ''), original_filename)
  where id = (res->>'id')::bigint;
  return res || jsonb_build_object('original_filename', p_original_filename);
end $$;

revoke all on function rrm_operations.agent_records_pass(text, text, bigint) from public, anon, authenticated;
revoke all on function public.org_records_redeem_pass(text), public.org_records_intake_register(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.org_records_redeem_pass(text), public.org_records_intake_register(text, text, text, text)
  to service_role;
