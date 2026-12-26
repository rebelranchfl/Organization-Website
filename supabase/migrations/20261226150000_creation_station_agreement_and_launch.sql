-- AI-Agent: Claude Code (Claude Opus 5.6) · 2026-12-26
-- Creation Station launch: signed agreement before payment, one set of rules for everyone under 18,
-- page reports, closed accounts, and the list of families whose things are due for deletion.
-- Owner decisions: December 25 and 26, 2026.

create table public.creation_agreements (
  version integer primary key,
  title text not null,
  agreement jsonb not null,
  notice jsonb not null,
  created_at timestamptz not null default now()
);

create table public.creation_agreement_signatures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  signer_email text not null,
  signer_name text not null check (length(btrim(signer_name)) between 3 and 120),
  relationship text not null check (relationship in ('parent','guardian','adult_maker')),
  covers_children boolean not null,
  version integer not null references public.creation_agreements(version),
  signed_text text not null,
  signed_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create index creation_agreement_signatures_user on public.creation_agreement_signatures(user_id, version);

-- The kids' side stays closed until a mailing address is here: the federal children's rule needs one in the notice.
create table public.creation_station_settings (
  id boolean primary key default true check (id),
  mailing_address text,
  phone text not null,
  email text not null,
  updated_at timestamptz not null default now()
);
insert into public.creation_station_settings(phone,email) values ('352-507-9379','info@ffnchurch.org');

create table public.creation_closed_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reason text not null,
  closed_by uuid,
  closed_at timestamptz not null default now()
);

create table public.creation_page_reports (
  id uuid primary key default gen_random_uuid(),
  website_request_id uuid not null references public.creator_website_requests(id) on delete cascade,
  reason text not null check (reason in ('child_information','not_allowed','copyright','other')),
  details text check (length(details) <= 1000),
  status text not null default 'new' check (status in ('new','handled')),
  created_at timestamptz not null default now()
);

create table public.creation_family_cleanup (
  user_id uuid not null references auth.users(id) on delete cascade,
  ended_at timestamptz not null,
  warned_at timestamptz,
  deleted_at timestamptz,
  primary key (user_id, ended_at)
);

alter table public.creation_agreements enable row level security;
alter table public.creation_agreement_signatures enable row level security;
alter table public.creation_station_settings enable row level security;
alter table public.creation_closed_accounts enable row level security;
alter table public.creation_page_reports enable row level security;
alter table public.creation_family_cleanup enable row level security;

revoke all on public.creation_agreements, public.creation_agreement_signatures, public.creation_station_settings,
  public.creation_closed_accounts, public.creation_page_reports, public.creation_family_cleanup from anon, authenticated;
grant select on public.creation_agreement_signatures, public.creation_page_reports, public.creation_closed_accounts to authenticated;
grant select, update on public.creation_station_settings to authenticated;
grant update (status) on public.creation_page_reports to authenticated;
grant select, insert, update on public.creation_agreements, public.creation_agreement_signatures, public.creation_station_settings,
  public.creation_closed_accounts, public.creation_page_reports, public.creation_family_cleanup to service_role;

create policy signatures_read_own on public.creation_agreement_signatures for select to authenticated
  using (user_id = (select auth.uid()) or private.is_creation_station_admin());
create policy settings_admin_read on public.creation_station_settings for select to authenticated using (private.is_creation_station_admin());
create policy settings_admin_update on public.creation_station_settings for update to authenticated
  using (private.is_creation_station_admin()) with check (private.is_creation_station_admin());
create policy closed_admin_read on public.creation_closed_accounts for select to authenticated using (private.is_creation_station_admin());
create policy reports_admin_read on public.creation_page_reports for select to authenticated using (private.is_creation_station_admin());
create policy reports_admin_update on public.creation_page_reports for update to authenticated
  using (private.is_creation_station_admin()) with check (private.is_creation_station_admin());

-- The server role could not read these, so every buyer's order request on a Studio page was refused,
-- and the "your page is live" email could not be prepared.
grant select on public.creator_website_requests, public.creator_studio_products, public.studio_order_requests,
  public.creator_projects, public.project_assets, public.seller_creator_affiliations to service_role;
grant insert on public.studio_order_requests to service_role;
grant delete on public.creator_website_requests to service_role;

-- Anyone signed in could upload to the public picture folder. Now it takes a paid membership.
alter policy studio_public_storage_insert on storage.objects
  with check (bucket_id = 'creation-station-studio-public' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (private.has_active_creation_station_membership() or private.is_creation_station_admin()));

insert into public.creation_agreements(version,title,agreement,notice) values (1,'Creation Station parent and member agreement',
$txt$[
 [
  "Who is signing",
  "I am 18 or older and this is my account. If I add a child, I am that child’s parent or legal guardian, and I agree to my child using Creation Station the way the children’s privacy notice describes. The parts of this agreement about children apply only if I add a child."
 ],
 [
  "This is our page",
  "Rebel Ranch Ministries gives me a workspace and, if my plan includes it, a page to list what we make. I decide what goes on it. Nothing goes public until I approve it, and I can take it down at any time."
 ],
 [
  "Everything listed belongs to me",
  "My child makes things as part of our family’s own activity, with my permission, under my direction, and with materials I provide or approve. Those items are mine from the time they are made. If my child has any ownership in an item, my child and I agree it passes to me before it is listed. I sell my own items. What I do with the money for my child is between me and my child."
 ],
 [
  "Rebel Ranch Ministries is not the seller",
  "Rebel Ranch Ministries never owns, holds or sells anything of ours. It is not our agent, partner, employer or seller. I handle messages, prices, payment, delivery, refunds, product safety, labels, permits and any tax. Rebel Ranch Ministries does not collect the money for our sales and does not check or guarantee our products."
 ],
 [
  "I supervise",
  "I am the contact for buyers. I will arrange and attend any pickup or meeting. My child will not meet or message a buyer alone."
 ],
 [
  "No personal information about children",
  "This is a rule for using Creation Station. My child uses a nickname or studio name, never a full name. We will not type, upload or show any of these for a child: full name, face or voice, home address, email, phone number, school, location, birth date, health information, or social media account. Photos show the item, not the child."
 ],
 [
  "What can never be posted",
  "Nudity or anything sexual. Anything violent, gross, hateful or cruel. Anything illegal, stolen or copied from someone else. Weapons, drugs, alcohol, tobacco or vaping items. Unsafe or recalled products. False claims, including health claims. Rebel Ranch Ministries decides what breaks this rule."
 ],
 [
  "I am responsible for every upload",
  "I check everything before it is posted, including what my child types or uploads. Anything posted from my account counts as posted by me. Rebel Ranch Ministries does not check posts first and does not promise to catch problems."
 ],
 [
  "What happens if we break the rules",
  "Rebel Ranch Ministries takes the item or page down right away. My membership ends, billing stops, and we are not allowed back. Illegal material may be reported to the authorities."
 ],
 [
  "Membership and billing",
  "A child can only take part under my paid membership. My payment confirms that I am the adult giving permission. PayPal charges the monthly price shown at checkout every month until I cancel. I can cancel at any time from my Creation Station account page or in PayPal. I keep access until the end of the month I paid for. When my membership ends, our page comes down that day and our Creation Station things are deleted 30 days later."
 ],
 [
  "Rebel Ranch Local",
  "Only adults can have a Rebel Ranch Local account. If I list something my child made there, I list it as the adult seller."
 ],
 [
  "No promise of income",
  "This is a program for learning. We may earn money, break even or lose money."
 ],
 [
  "I RELEASE REBEL RANCH",
  "For myself, I give up any claim against Faith, Family & Nature Church, Inc., Rebel Ranch Ministries, Creation Station, and their leaders, workers and volunteers that comes from our page, our posts, our items, our sales, or our dealings with buyers. This includes claims that they were negligent, meaning careless."
 ],
 [
  "I PAY IF SOMEONE BLAMES THEM FOR US",
  "If anyone makes a claim against them because of something my family made, posted, sold, or did against these rules, I will defend them and pay the cost, including lawyer fees. This applies even if the claim says they were partly negligent, for example by not catching a bad post."
 ],
 [
  "What the release and promise to pay do not cover",
  "They do not cover harm Rebel Ranch Ministries causes on purpose. They do not take away my child’s own right to make a claim for an injury, except as Florida law allows. If a court strikes one part of this agreement, the rest still stands. Florida law applies."
 ]
]$txt$::jsonb,
$txt$[
 [
  "Your permission comes first",
  "We need a parent’s or guardian’s permission before a child under 18 can use Creation Station. We will not collect, use or share anything about your child unless you give it. You give permission by signing the agreement and then paying for the membership from your own PayPal account. PayPal sends you a receipt for each payment. If you never finish, no child can be added, and you can ask us to delete what you gave us."
 ],
 [
  "Who we are",
  "Creation Station is a program of Rebel Ranch Ministries, a ministry of Faith, Family & Nature Church, Inc. Mail: {address}. Phone: {phone}. Email: {email}."
 ],
 [
  "What we do not want",
  "We do not ask for a child’s full name, face, voice, address, email, phone number, school, location, birth date or health information. Please do not enter it anywhere."
 ],
 [
  "What we keep about a child",
  "A nickname, an age group, a Kid Mode PIN, and what the child makes: project titles, notes, photos of the item, and progress. For a live session, you also give a first name or nickname and an age."
 ],
 [
  "What we keep about you",
  "Your name, email, relationship to the child, signed agreement, membership and payment status, and how you want buyers to pay you. PayPal handles the payment. We never see your card number."
 ],
 [
  "What we use it for",
  "Only to run your family’s projects and page. We do not sell it, use it for advertising, track location, or build profiles of children. Photos are cleaned of hidden location information before they are saved."
 ],
 [
  "Who else handles it",
  "These companies do a job for us: Supabase stores the information, Resend sends our email, OneSignal sends alerts to the adult’s device, PayPal takes membership payments, GitHub hosts the website, and Formspree delivers the live session form. Live sessions use a video meeting service. Buyers who write to you give their name, contact details and order, and only you and our administrator can see them."
 ],
 [
  "What is public",
  "Nothing about your child is public unless you choose to publish a page. A public page is optional, and a child can use the private workspace without one. A page shows only what you approve: the studio name, story, items and links."
 ],
 [
  "Live sessions",
  "The camera is optional. Children use a nickname. We do not record sessions that children join."
 ],
 [
  "How long we keep it",
  "Your public page goes offline the day your membership ends. We delete your child’s nickname, projects, notes and photos, and buyer messages sent to your page, 30 days after that. If you delete a child from your account, it is removed right away. We keep your signed agreement and payment records for 5 years in case of a dispute or tax question. Backup copies held by our storage company are replaced on its own schedule."
 ],
 [
  "Your rights",
  "You can see and download what is stored about your child, have it deleted, or stop your child’s use at any time from your Creation Station account page. You can also write, call or email us."
 ]
]$txt$::jsonb);

-- What visitors and parents read, with the contact details filled in, and what is open for sale right now.
create or replace function public.creation_station_agreement()
returns jsonb language sql stable security definer set search_path to '' as $$
  with s as (select * from public.creation_station_settings where id),
       a as (select * from public.creation_agreements order by version desc limit 1)
  select jsonb_build_object(
    'version', a.version, 'title', a.title, 'agreement', a.agreement,
    'notice', (select jsonb_agg(jsonb_build_array(x.item->>0,
        replace(replace(replace(x.item->>1, '{address}', coalesce(s.mailing_address, 'being added')), '{phone}', s.phone), '{email}', s.email)) order by x.n)
      from jsonb_array_elements(a.notice) with ordinality x(item, n)),
    'children_open', nullif(btrim(s.mailing_address), '') is not null,
    'sessions_open', exists (select 1 from public.live_classes c where c.is_published and c.starts_at > now()))
  from a, s
$$;
revoke all on function public.creation_station_agreement() from public;
grant execute on function public.creation_station_agreement() to anon, authenticated, service_role;

create or replace function public.creation_station_sign_agreement(p_version integer, p_name text, p_relationship text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_doc jsonb := public.creation_station_agreement();
  v_row public.creation_agreement_signatures%rowtype;
begin
  if v_uid is null then raise exception 'Please sign in first.'; end if;
  if exists (select 1 from public.creation_closed_accounts where user_id = v_uid) then
    raise exception 'This account is closed and cannot rejoin Creation Station.';
  end if;
  if p_version is distinct from (v_doc->>'version')::integer then
    raise exception 'The agreement was updated. Please reload the page and read the new one.';
  end if;
  if p_relationship is null or p_relationship not in ('parent','guardian','adult_maker') then raise exception 'Please choose who this membership is for.'; end if;
  if p_relationship <> 'adult_maker' and not (v_doc->>'children_open')::boolean then
    raise exception 'Children’s sign-up opens soon. You can join as an adult maker now.';
  end if;
  if length(btrim(coalesce(p_name, ''))) < 3 or position(' ' in btrim(p_name)) = 0 then
    raise exception 'Please type your full first and last name.';
  end if;
  select email into v_email from auth.users where id = v_uid;
  insert into public.creation_agreement_signatures(user_id, signer_email, signer_name, relationship, covers_children, version, signed_text)
  values (v_uid, coalesce(v_email, ''), btrim(p_name), p_relationship, p_relationship <> 'adult_maker', p_version,
    (select string_agg((i->>0) || E'\n' || (i->>1), E'\n\n' order by part, n)
     from (select 1 part, n, i from jsonb_array_elements(v_doc->'notice') with ordinality t(i, n)
           union all select 2, n, i from jsonb_array_elements(v_doc->'agreement') with ordinality t(i, n)) q))
  returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'signed_at', v_row.signed_at, 'covers_children', v_row.covers_children);
end $$;
revoke all on function public.creation_station_sign_agreement(integer, text, text) from public, anon;
grant execute on function public.creation_station_sign_agreement(integer, text, text) to authenticated;

create or replace function private.creation_agreement_signed(p_user uuid, p_for_child boolean, p_current boolean default true)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.creation_agreement_signatures s
    where s.user_id = p_user and s.withdrawn_at is null and (s.covers_children or not p_for_child)
      and (not p_current or s.version = (select max(version) from public.creation_agreements)))
$$;
revoke all on function private.creation_agreement_signed(uuid, boolean, boolean) from public;
grant execute on function private.creation_agreement_signed(uuid, boolean, boolean) to authenticated, service_role;

-- No child profile, project, photo or page without a current signature that covers children,
-- and no email address or phone number in anything saved for a child.
create or replace function private.creation_rules_guard()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_new jsonb := to_jsonb(new);
  v_creator uuid;
  v_child boolean;
  v_text text;
begin
  if (select auth.uid()) is null or private.is_creation_station_admin() then return new; end if;
  if tg_table_name = 'creator_profiles' then
    v_child := v_new->>'creator_type' = 'child';
  else
    v_creator := case when tg_table_name = 'creator_studio_products'
      then (select r.creator_id from public.creator_website_requests r where r.id = (v_new->>'website_request_id')::uuid)
      else (v_new->>'creator_id')::uuid end;
    select c.creator_type = 'child' into v_child from public.creator_profiles c where c.id = v_creator;
  end if;
  v_child := coalesce(v_child, false);
  if not private.creation_agreement_signed((v_new->>'owner_user_id')::uuid, v_child) then
    raise exception 'Please read and sign the Creation Station agreement first.';
  end if;
  if v_child then
    v_text := concat_ws(' ', v_new->>'display_name', v_new->>'public_name', v_new->>'title', v_new->>'notes', v_new->>'story',
      v_new->>'products', v_new->>'description', v_new->>'brand_name', v_new->>'caption', v_new->>'bio', v_new->>'catchphrase', v_new->>'stage_data');
    if v_text ~* '[a-z0-9._%+-]+@[a-z0-9-]+\.[a-z]{2,}' or v_text ~ '(^|[^0-9])\(?[0-9]{3}\)?[ .-][0-9]{3}[ .-][0-9]{4}([^0-9]|$)' then
      raise exception 'Please take out the phone number or email address. A child’s page can never show one.';
    end if;
  end if;
  return new;
end $$;

create trigger creation_rules_guard before insert or update on public.creator_profiles for each row execute function private.creation_rules_guard();
create trigger creation_rules_guard before insert or update on public.creator_projects for each row execute function private.creation_rules_guard();
create trigger creation_rules_guard before insert or update on public.project_assets for each row execute function private.creation_rules_guard();
create trigger creation_rules_guard before insert or update on public.creator_website_requests for each row execute function private.creation_rules_guard();
create trigger creation_rules_guard before insert or update on public.creator_studio_products for each row execute function private.creation_rules_guard();
create trigger creation_rules_guard before insert or update on public.creator_portfolios for each row execute function private.creation_rules_guard();
create trigger creation_rules_guard before insert or update on public.creator_companions for each row execute function private.creation_rules_guard();
create trigger creation_rules_guard before insert or update on public.class_registrations for each row execute function private.creation_rules_guard();

-- Checkout: signature first, closed accounts stay out, and live sessions sell only when one is on the calendar.
create or replace function private.creation_checkout_guard()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_offer text := to_jsonb(new)->>'offer_code';
begin
  if tg_op = 'UPDATE' and new.status <> 'pending' then return new; end if;
  if exists (select 1 from public.creation_closed_accounts where user_id = new.user_id) then raise exception 'account_closed'; end if;
  if not private.creation_agreement_signed(new.user_id, false) then raise exception 'agreement_required'; end if;
  if v_offer in ('club','club_studio_bundle','club_all_access_bundle','live_session_trial')
     and not exists (select 1 from public.live_classes c where c.is_published and c.starts_at > now()) then
    raise exception 'sessions_not_scheduled';
  end if;
  return new;
end $$;
create trigger creation_checkout_guard before insert or update on public.payment_checkout_attempts for each row execute function private.creation_checkout_guard();
create trigger creation_checkout_guard before insert or update on public.live_session_checkout_attempts for each row execute function private.creation_checkout_guard();

create or replace function private.studio_is_publicly_listed(p_request_id uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (
    select 1
    from public.creator_website_requests r
    join public.creator_profiles c on c.id = r.creator_id
    where r.id = p_request_id
      and r.status in ('approved','published')
      and r.public_slug is not null
      and nullif(btrim(r.parent_approver_name), '') is not null
      and nullif(btrim(r.parent_approver_relationship), '') is not null
      and r.parent_approved_at is not null
      and nullif(btrim(r.consent_statement), '') is not null
      and (
        private.is_creation_station_admin()
        or (
          private.creation_agreement_signed(r.owner_user_id, c.creator_type = 'child', false)
          and not exists (select 1 from public.creation_closed_accounts x where x.user_id = r.owner_user_id)
          and exists (
            select 1
            from public.memberships m
            where m.user_id = r.owner_user_id
              and m.program_code = 'creation_station'
              and m.offer_code in ('creator_website','club_all_access_bundle')
              and m.membership_status in ('active','past_due')
              and (m.starts_at is null or m.starts_at <= now())
              and (m.ends_at is null or m.ends_at > now())
          )
        )
      )
  )
$$;

-- Families whose paid membership has ended: a warning email from day 23, deletion from day 30.
create or replace function public.creation_station_cleanup_due()
returns table (user_id uuid, ended_at timestamptz, step text)
language sql stable security definer set search_path to '' as $$
  with ended as (
    select m.user_id, max(m.ends_at) ended_at from public.memberships m
    where m.program_code = 'creation_station' and m.ends_at is not null
    group by m.user_id
    having max(m.ends_at) <= now() - interval '23 days'
  )
  select e.user_id, e.ended_at, case when c.warned_at is null then 'warn' else 'delete' end
  from ended e
  left join public.creation_family_cleanup c on c.user_id = e.user_id and c.ended_at = e.ended_at
  where c.deleted_at is null
    and not exists (select 1 from public.memberships m where m.user_id = e.user_id and m.program_code = 'creation_station'
      and m.membership_status in ('active','past_due') and (m.ends_at is null or m.ends_at > now()))
    and not exists (select 1 from public.user_roles u where u.user_id = e.user_id and u.role = 'admin')
    and (exists (select 1 from public.creator_profiles p where p.owner_user_id = e.user_id)
      or exists (select 1 from public.households h where h.owner_user_id = e.user_id))
    and (c.warned_at is null or (c.warned_at <= now() - interval '6 days' and e.ended_at <= now() - interval '30 days'))
$$;
revoke all on function public.creation_station_cleanup_due() from public, anon, authenticated;
grant execute on function public.creation_station_cleanup_due() to service_role;

select cron.schedule('creation-station-daily', '25 14 * * *', $cron$
  select net.http_post(
    url := 'https://dfrwxpuojeiykaignyny.supabase.co/functions/v1/creation-station-family',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-booking-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'booking_cron_secret')),
    body := '{"action":"daily"}'::jsonb,
    timeout_milliseconds := 60000
  );
$cron$);
