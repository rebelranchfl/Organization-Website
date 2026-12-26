-- AI-Agent: Claude Code (Claude Opus 5.6) · 2026-12-26
-- A family that is closed for breaking the rules loses access right away, even though the month they paid for has not ended.
-- The server function that removes a family's things 30 days after they leave needs permission to do it.

create or replace function private.has_active_creation_station_membership()
returns boolean language sql stable security definer set search_path to '' as $$
  select not exists (select 1 from public.creation_closed_accounts x where x.user_id = (select auth.uid()))
    and exists (
    select 1
    from public.memberships
    where user_id = (select auth.uid())
      and program_code = 'creation_station'
      and (
        membership_status = 'active'
        or (
          membership_status = 'past_due'
          and ends_at is not null
          and ends_at > now()
        )
      )
      and (starts_at is null or starts_at <= now())
      and (ends_at is null or ends_at > now())
  );
$$;

create or replace function private.creation_station_tier_rank()
returns integer language sql stable security definer set search_path to '' as $$
 select coalesce(max(case offer_code
   when 'young_creator_family' then 1
   when 'club_studio_bundle' then 1
   when 'creator_development' then 2
   when 'creator_website' then 3
   when 'club_all_access_bundle' then 3
   else 0 end),0)
 from public.memberships where user_id=(select auth.uid()) and program_code='creation_station'
 and membership_status in ('active','past_due') and (starts_at is null or starts_at<=now()) and (ends_at is null or ends_at>now())
 and not exists (select 1 from public.creation_closed_accounts x where x.user_id=(select auth.uid()))
$$;

grant select, delete on public.creator_projects, public.creator_portfolios, public.creator_companions,
  public.class_registrations, public.creation_activity to service_role;
