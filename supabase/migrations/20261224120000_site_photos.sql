-- Site photos: owner uploads in the back office (Site Photos tab); public pages show them.
-- Owner decision 2026-12-24: photo areas cycle through the photos in their folder and hide when it is empty;
-- photos fill the frame with a focus point (top, center, bottom).
-- AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-photos', 'site-photos', true, 5242880, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;

create policy site_photos_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'site-photos' and (select private.is_admin()));
create policy site_photos_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'site-photos' and (select private.is_admin()))
  with check (bucket_id = 'site-photos' and (select private.is_admin()));
create policy site_photos_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'site-photos' and (select private.is_admin()));

create table public.site_photos (
  id uuid primary key default gen_random_uuid(),
  spot text not null check (spot ~ '^[a-z0-9-]{1,40}$'),
  path text not null unique check (path like spot || '/%'),
  alt text not null default '' check (char_length(alt) <= 200),
  focus text not null default 'center' check (focus in ('top','center','bottom')),
  width int check (width > 0),
  height int check (height > 0),
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index site_photos_spot_idx on public.site_photos (spot, sort_order, created_at);
alter table public.site_photos enable row level security;
create policy site_photos_public_read on public.site_photos for select to anon, authenticated using (active);
create policy site_photos_admin_read on public.site_photos for select to authenticated using ((select private.is_admin()));
create policy site_photos_admin_insert on public.site_photos for insert to authenticated with check ((select private.is_admin()));
create policy site_photos_admin_update on public.site_photos for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy site_photos_admin_delete on public.site_photos for delete to authenticated using ((select private.is_admin()));
grant select on public.site_photos to anon, authenticated;
grant insert, update, delete on public.site_photos to authenticated;
