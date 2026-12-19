-- RRM back office: let the owner delete records an agent flagged for review (needs_owner), not only
-- inbox/archived ones. Owner control requested 2026-12-19.
-- AI-Agent: Claude (claude-opus-5-5) · Session: Business Org — FFN governing documents and org records (2026-12-19)
-- Applied to production 2026-12-19.
create or replace function public.rrm_bo_records_delete(p_id bigint, p_confirm_title text)
returns text language plpgsql security definer set search_path = '' as $$
declare r rrm_operations.org_records;
begin
  perform rrm_operations.org_records_require_admin();
  select * into r from rrm_operations.org_records where id = p_id;
  if not found then raise exception 'Record not found'; end if;
  if r.status not in ('archived', 'inbox', 'needs_owner') then raise exception 'Archive this record first, then delete it'; end if;
  if btrim(coalesce(p_confirm_title, '')) <> r.title then raise exception 'Type the record title exactly to confirm deletion'; end if;
  delete from rrm_operations.org_records where id = p_id;
  return r.storage_path;
end $$;
