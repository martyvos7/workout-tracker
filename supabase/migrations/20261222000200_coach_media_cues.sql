-- Coach media and cues (TRN-1, TRN-2), 2026-12-22.
-- * exercises.video_url: a form video link on a custom exercise, set by its owner.
-- * exercise_media: a trainer's own video link / upload and cue for any exercise (library or custom),
--   shown to that trainer's clients only.
-- * planned_exercises.coach_cue: a short coaching cue for one exercise in one plan day.
-- * Storage bucket exercise-videos (private): <trainer_id>/<exercise_id>.<ext>, trainer writes,
--   their clients read through signed URLs.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
alter table public.exercises
  add column if not exists video_url text
  check (video_url is null or (video_url ~ '^https://[^\s]+$' and char_length(video_url) <= 500));

alter table public.planned_exercises
  add column if not exists coach_cue text
  check (coach_cue is null or char_length(coach_cue) between 1 and 280);

-- ---------------------------------------------------------------------------
-- Helper: the caller's trainer(s) (at most one today). Security definer so policies
-- can use it without going through trainer_clients RLS.
-- ---------------------------------------------------------------------------
create or replace function public.my_trainer_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select trainer_id from public.trainer_clients where client_id = auth.uid()
$$;
revoke all on function public.my_trainer_ids() from public, anon;
grant execute on function public.my_trainer_ids() to authenticated;

-- True if the caller has a trainer account.
create or replace function public.is_trainer_account() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_trainer)
$$;
revoke all on function public.is_trainer_account() from public, anon;
grant execute on function public.is_trainer_account() to authenticated;

-- ---------------------------------------------------------------------------
-- exercise_media
-- ---------------------------------------------------------------------------
create table if not exists public.exercise_media (
  trainer_id uuid not null references auth.users (id) on delete cascade,
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  video_url text check (video_url is null or (video_url ~ '^https://[^\s]+$' and char_length(video_url) <= 500)),
  -- Uploaded file in the exercise-videos bucket; must sit in the trainer's own folder.
  video_path text check (video_path is null or (char_length(video_path) <= 200 and split_part(video_path, '/', 1) = trainer_id::text)),
  cue text check (cue is null or char_length(cue) between 1 and 280),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (trainer_id, exercise_id)
);
create index if not exists exercise_media_exercise_idx on public.exercise_media (exercise_id);
drop trigger if exists exercise_media_updated_at on public.exercise_media;
create trigger exercise_media_updated_at before update on public.exercise_media
  for each row execute function public.set_updated_at();
alter table public.exercise_media enable row level security;

-- The trainer manages their own media, only for exercises they can use for a client:
-- the built-in library, their own customs, or a linked client's customs.
create policy "exercise_media: trainer reads own" on public.exercise_media for select to authenticated
  using (trainer_id = (select auth.uid()));
create policy "exercise_media: trainer inserts own" on public.exercise_media for insert to authenticated
  with check (
    trainer_id = (select auth.uid())
    and (select public.is_trainer_account())
    and exists (
      select 1 from public.exercises e where e.id = exercise_id
        and (e.user_id is null or e.user_id = (select auth.uid()) or e.user_id in (select public.my_client_ids()))
    )
  );
create policy "exercise_media: trainer updates own" on public.exercise_media for update to authenticated
  using (trainer_id = (select auth.uid()))
  with check (
    trainer_id = (select auth.uid())
    and (select public.is_trainer_account())
    and exists (
      select 1 from public.exercises e where e.id = exercise_id
        and (e.user_id is null or e.user_id = (select auth.uid()) or e.user_id in (select public.my_client_ids()))
    )
  );
create policy "exercise_media: trainer deletes own" on public.exercise_media for delete to authenticated
  using (trainer_id = (select auth.uid()));
-- Clients read their own trainer's media, for exercises they can see (library or their own).
create policy "exercise_media: client reads trainer's" on public.exercise_media for select to authenticated
  using (
    trainer_id in (select public.my_trainer_ids())
    and exists (select 1 from public.exercises e where e.id = exercise_id and (e.user_id is null or e.user_id = (select auth.uid())))
  );

-- ---------------------------------------------------------------------------
-- Storage: private bucket for uploaded form videos (about 50 MB each).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('exercise-videos', 'exercise-videos', false, 52428800, array['video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "exercise-videos: trainer reads own" on storage.objects for select to authenticated
  using (bucket_id = 'exercise-videos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "exercise-videos: client reads trainer's" on storage.objects for select to authenticated
  using (bucket_id = 'exercise-videos' and (storage.foldername(name))[1] in (select t::text from public.my_trainer_ids() t));
create policy "exercise-videos: trainer uploads own" on storage.objects for insert to authenticated
  with check (bucket_id = 'exercise-videos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.is_trainer_account()));
create policy "exercise-videos: trainer updates own" on storage.objects for update to authenticated
  using (bucket_id = 'exercise-videos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'exercise-videos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.is_trainer_account()));
create policy "exercise-videos: trainer deletes own" on storage.objects for delete to authenticated
  using (bucket_id = 'exercise-videos' and (storage.foldername(name))[1] = (select auth.uid())::text);
