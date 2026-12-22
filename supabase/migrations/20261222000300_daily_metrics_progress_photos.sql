-- Daily body tracking and progress photos (PRG-1, PRG-2).
-- daily_metrics: one row per user per day (weight, steps, water). The client owns their rows;
-- their trainer can read them. Friends never see these (no friend policy on purpose).
-- progress_photos: rows point at objects in the private 'progress-photos' bucket, path
-- '<user_id>/<photo id>.jpg'. The client owns rows and objects; their trainer can read both.
-- Images are only ever shown through expiring signed URLs.

-- ---------------------------------------------------------------------------
-- daily_metrics
-- ---------------------------------------------------------------------------
create table if not exists public.daily_metrics (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  weight_kg numeric(5, 2) check (weight_kg is null or (weight_kg > 0 and weight_kg < 700)),
  steps int check (steps is null or (steps >= 0 and steps <= 200000)),
  water_ml int check (water_ml is null or (water_ml >= 0 and water_ml <= 20000)),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.daily_metrics enable row level security;
revoke all on public.daily_metrics from anon;

create policy "daily_metrics: own rows" on public.daily_metrics for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "daily_metrics: trainer reads client" on public.daily_metrics for select to authenticated
  using (user_id in (select public.my_client_ids()));

create or replace function public._daily_metrics_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public._daily_metrics_touch() from public, anon;

create trigger daily_metrics_touch before update on public.daily_metrics
  for each row execute function public._daily_metrics_touch();

-- ---------------------------------------------------------------------------
-- progress_photos
-- ---------------------------------------------------------------------------
create table if not exists public.progress_photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  taken_on date not null default current_date,
  pose text check (pose in ('front', 'side', 'back', 'other')),
  path text not null,
  created_at timestamptz not null default now(),
  -- The row can only point at its owner's own object.
  constraint progress_photos_path check (path = user_id::text || '/' || id::text || '.jpg')
);
create index if not exists progress_photos_user_day on public.progress_photos (user_id, taken_on desc);
alter table public.progress_photos enable row level security;
revoke all on public.progress_photos from anon;

create policy "progress_photos: own rows" on public.progress_photos for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "progress_photos: trainer reads client" on public.progress_photos for select to authenticated
  using (user_id in (select public.my_client_ids()));

-- ---------------------------------------------------------------------------
-- Storage: private bucket, JPEG only, 5 MB cap (photos are resized on the device first).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('progress-photos', 'progress-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "progress-photos: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "progress-photos: trainer reads client" on storage.objects for select to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] in (select c::text from public.my_client_ids() c));

create policy "progress-photos: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "progress-photos: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
