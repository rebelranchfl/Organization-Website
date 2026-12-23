-- RRM back office: private invoices and payment receipts for Faith, Family & Nature Church, Inc.
-- AI-Agent: Claude (claude-opus-5-6) · Session: Zoho receipts and back office invoices (2026-12-23)
-- Owner direction 2026-12-23: branded, fully editable invoices and receipts in the back office, with
-- cash tendered / change, payment reference numbers, owner-added fields and sections, and private storage.
--
-- Design:
--  * Tables live in rrm_operations (not exposed to the API), RLS on, no direct grants.
--  * The page calls only public.rrm_bo_billing_* functions, which require the owner (admin) account.
--  * Every document change goes to the hash-chained audit history. Settings (letterhead, wording) do not,
--    because they can hold a replacement logo image.
--  * Numbers are assigned here when a document is first saved, and are unique.
--  * Zoho Books stays the official books. These records do not post to Zoho.

create table if not exists rrm_operations.billing_settings (
  id boolean primary key default true check (id),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 1500000),
  next_invoice bigint not null default 1 check (next_invoice > 0),
  next_receipt bigint not null default 1 check (next_receipt > 0),
  updated_at timestamptz not null default now()
);
insert into rrm_operations.billing_settings (id) values (true) on conflict do nothing;

create table if not exists rrm_operations.billing_documents (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('invoice','receipt')),
  number text not null unique check (length(btrim(number)) between 1 and 60),
  doc_date date not null,
  customer text not null check (length(btrim(customer)) between 1 and 200),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 200000),
  voided_at timestamptz,
  void_reason text check (length(void_reason) <= 500),
  created_by_user uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint billing_void_has_reason check (voided_at is null or length(btrim(void_reason)) > 0)
);
alter table rrm_operations.billing_settings enable row level security;
alter table rrm_operations.billing_documents enable row level security;
revoke all on rrm_operations.billing_settings, rrm_operations.billing_documents from public, anon, authenticated;

drop trigger if exists audit_change on rrm_operations.billing_documents;
create trigger audit_change after insert or update or delete on rrm_operations.billing_documents
  for each row execute function rrm_operations.audit_change();

create or replace function rrm_operations.billing_require_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(private.is_admin(), false) then
    raise exception 'Only the owner can use invoices and receipts';
  end if;
end $$;

create or replace function public.rrm_bo_billing_load()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform rrm_operations.billing_require_admin();
  return jsonb_build_object(
    'settings', (select s.data from rrm_operations.billing_settings s),
    'documents', coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at desc)
                           from rrm_operations.billing_documents d), '[]'::jsonb));
end $$;

create or replace function public.rrm_bo_billing_save_settings(p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform rrm_operations.billing_require_admin();
  update rrm_operations.billing_settings set data = p_data, updated_at = now() where id;
end $$;

create or replace function public.rrm_bo_billing_save(
  p_id uuid, p_kind text, p_number text, p_doc_date date, p_customer text, p_data jsonb,
  p_expected timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d rrm_operations.billing_documents; s rrm_operations.billing_settings; n bigint; num text; prefix text;
begin
  perform rrm_operations.billing_require_admin();
  if p_kind is null or p_kind not in ('invoice','receipt') then raise exception 'Unknown document type'; end if;
  if nullif(btrim(p_customer), '') is null then raise exception 'Enter the customer name before saving'; end if;
  if p_doc_date is null then raise exception 'Enter the document date before saving'; end if;
  num := nullif(btrim(p_number), '');
  if num is not null and exists (select 1 from rrm_operations.billing_documents b
                                 where b.number = num and b.id is distinct from p_id) then
    raise exception 'Number % is already used on another document', num;
  end if;
  if num is null then
    select * into s from rrm_operations.billing_settings where id for update;
    n := case when p_kind = 'invoice' then s.next_invoice else s.next_receipt end;
    prefix := coalesce(s.data->'pre'->>p_kind, case when p_kind = 'invoice' then 'FFN-INV-' else 'FFN-REC-' end);
    loop
      num := prefix || case when n < 10000 then lpad(n::text, 4, '0') else n::text end;
      n := n + 1;
      exit when not exists (select 1 from rrm_operations.billing_documents b where b.number = num);
    end loop;
    if p_kind = 'invoice' then update rrm_operations.billing_settings set next_invoice = n where id;
    else update rrm_operations.billing_settings set next_receipt = n where id; end if;
  end if;
  if p_id is null then
    insert into rrm_operations.billing_documents (kind, number, doc_date, customer, data, created_by_user)
    values (p_kind, num, p_doc_date, btrim(p_customer), p_data, (select auth.uid())) returning * into d;
  else
    select * into d from rrm_operations.billing_documents where id = p_id for update;
    if not found then raise exception 'That document no longer exists'; end if;
    if d.voided_at is not null then raise exception 'This document is void. Restore it before editing'; end if;
    if p_expected is not null and d.updated_at <> p_expected then
      raise exception 'This document was changed somewhere else. Reload the page before saving';
    end if;
    update rrm_operations.billing_documents set number = num, doc_date = p_doc_date,
      customer = btrim(p_customer), data = p_data, updated_at = clock_timestamp()
    where id = p_id returning * into d;
  end if;
  return to_jsonb(d);
end $$;

create or replace function public.rrm_bo_billing_void(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d rrm_operations.billing_documents;
begin
  perform rrm_operations.billing_require_admin();
  if nullif(btrim(p_reason), '') is null then raise exception 'Enter a reason for voiding'; end if;
  update rrm_operations.billing_documents set voided_at = now(), void_reason = btrim(p_reason),
    updated_at = clock_timestamp() where id = p_id returning * into d;
  if not found then raise exception 'That document no longer exists'; end if;
  return to_jsonb(d);
end $$;

create or replace function public.rrm_bo_billing_restore(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d rrm_operations.billing_documents;
begin
  perform rrm_operations.billing_require_admin();
  update rrm_operations.billing_documents set voided_at = null, void_reason = null,
    updated_at = clock_timestamp() where id = p_id returning * into d;
  if not found then raise exception 'That document no longer exists'; end if;
  return to_jsonb(d);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'rrm_operations.billing_require_admin()', 'public.rrm_bo_billing_load()',
    'public.rrm_bo_billing_save_settings(jsonb)',
    'public.rrm_bo_billing_save(uuid,text,text,date,text,jsonb,timestamptz)',
    'public.rrm_bo_billing_void(uuid,text)', 'public.rrm_bo_billing_restore(uuid)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f like 'public.%' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
