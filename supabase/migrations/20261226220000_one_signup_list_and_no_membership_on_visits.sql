-- NOT APPLIED. Apply only with the owner's yes, together with publishing pull request 197.
-- AI-Agent: Claude (claude-opus-5-6) · Session: Audit public website against standards (2026-12-26)
-- 1. One sign-up list (handoff documents 65 and 66): public.rbap_waitlist also takes Join the Rebellion, new
--    experiences, RRM Local requests and program requests. Visitors can still only add a row, never read the list.
-- 2. Church membership is no longer part of a class or visit request (DEC-044). The Florida agritourism warning
--    stays on the form.

alter table public.rbap_waitlist drop constraint rbap_waitlist_kind_check;
alter table public.rbap_waitlist add constraint rbap_waitlist_kind_check
  check (kind in ('course', 'picnic', 'join', 'visits', 'local-buy', 'local-sell', 'program'));

create or replace function public.rbap_waitlist_add(p jsonb)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_kind text := case when p ->> 'kind' in ('picnic', 'join', 'visits', 'local-buy', 'local-sell', 'program')
                      then p ->> 'kind' else 'course' end;
  v_name text := left(btrim(coalesce(p ->> 'name', '')), 160);
  v_wanted text := left(btrim(coalesce(p ->> 'wanted', '')), 500);
  v_id uuid;
begin
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or length(v_email) > 254 then raise exception 'rbap:email'; end if;
  if (select count(*) from public.rbap_waitlist w where w.email = v_email and w.created_at > now() - interval '1 day') >= 5 then
    raise exception 'rbap:limit';
  end if;
  -- The short forms ask only for an email, so name and wish may be empty there.
  if v_kind not in ('course', 'picnic') then
    v_name := coalesce(nullif(v_name, ''), 'No name given');
    v_wanted := coalesce(nullif(v_wanted, ''), 'Keep me posted');
  end if;
  insert into public.rbap_waitlist (kind, name, email, wanted, offering_label)
  values (v_kind, v_name, v_email, v_wanted, left(nullif(btrim(coalesce(p ->> 'offering_label', '')), ''), 200))
  returning id into v_id;
  return v_id;
end;
$function$;

-- Change only the membership lines of the booking function; stop if the live function is not the one expected.
do $do$
declare
  d text := pg_get_functiondef('public.rbap_request_create(jsonb)'::regprocedure);
  parts text[][] := array[
    ['  if coalesce(p ->> ''membership_accepted'', ''false'') <> ''true'' then raise exception ''rbap:membership''; end if;' || chr(10), ''],
    ['v_cheese, v_pep, v_jars, v_role, now())', 'v_cheese, v_pep, v_jars, null, null)']];
  a int; b int;
begin
  for i in 1 .. array_length(parts, 1) loop
    if position(parts[i][1] in d) = 0 then raise exception 'rbap_request_create has changed: review this migration'; end if;
    d := replace(d, parts[i][1], parts[i][2]);
  end loop;
  a := position('  insert into public.ffn_memberships' in d);
  b := position('  foreach s in array v_starts loop' in d);
  if a = 0 or b < a then raise exception 'rbap_request_create has changed: review this migration'; end if;
  d := left(d, a - 1) || substr(d, b);
  execute d;
end;
$do$;
