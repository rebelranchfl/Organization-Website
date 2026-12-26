-- AI-Agent: Claude (claude-opus-5-6) · Session: Audit public website against standards (2026-12-26)
-- NOT APPLIED until the owner approves. Lets the weekly website check add rows to public.ops_backlog
-- (area "Website standards") and nothing else. The caller must know the token kept in the Vault as
-- "web_standards_token"; the same value is the GitHub Actions secret WEB_STANDARDS_TOKEN.
create or replace function public.web_standards_report(p_token text, p_problems jsonb)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  p record;
begin
  if not coalesce((select s.decrypted_secret = p_token from vault.decrypted_secrets s where s.name = 'web_standards_token'), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_problems) <> 'array' or jsonb_array_length(p_problems) > 100 then
    raise exception 'bad input' using errcode = '22023';
  end if;

  for p in select left(x->>'page', 80) as page, left(x->>'detail', 4000) as detail from jsonb_array_elements(p_problems) x loop
    update public.ops_backlog
       set detail = p.detail
     where area = 'Website standards' and item = p.page || '.html got worse' and status <> 'done';
    if not found then
      insert into public.ops_backlog (area, item, detail, who, link)
      values ('Website standards', p.page || '.html got worse', p.detail, 'claude', 'https://rebelranchministries.org/' || p.page || '.html');
    end if;
  end loop;

  -- Anything no longer reported is fixed.
  update public.ops_backlog b
     set status = 'done', done_at = now()
   where b.area = 'Website standards' and b.status <> 'done'
     and not exists (select 1 from jsonb_array_elements(p_problems) x where b.item = left(x->>'page', 80) || '.html got worse');
end;
$$;

revoke all on function public.web_standards_report(text, jsonb) from public;
grant execute on function public.web_standards_report(text, jsonb) to anon;
