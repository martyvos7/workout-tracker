-- Workout Tracker: initial schema, RLS and helper functions.
-- All weights are stored canonically in kilograms (numeric) and converted for display.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Utility: updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  preferred_units text not null default 'kg' check (preferred_units in ('kg', 'lb')),
  default_rest_seconds integer not null default 120 check (default_rest_seconds between 0 and 1800),
  default_increment_kg numeric(6,3) not null default 2.5 check (default_increment_kg > 0 and default_increment_kg <= 50),
  default_target_sets integer not null default 3 check (default_target_sets between 1 and 20),
  default_min_reps integer not null default 8 check (default_min_reps between 1 and 100),
  default_max_reps integer not null default 12 check (default_max_reps between 1 and 100),
  -- How many consecutive regressions before a cautious "consider reducing" suggestion. 0 = never.
  regressions_before_reduce integer not null default 2 check (regressions_before_reduce between 0 and 10),
  theme text not null default 'dark' check (theme in ('dark', 'light', 'system')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Create a profile automatically for every new auth user.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- exercises (user_id null = built-in library)
-- ---------------------------------------------------------------------------
create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  muscle_groups text[] not null default '{}',
  equipment text not null default 'other',
  movement_type text not null default 'compound' check (movement_type in ('compound', 'isolation', 'other')),
  is_custom boolean not null default false,
  is_bodyweight boolean not null default false,
  instructions text,
  default_rest_seconds integer check (default_rest_seconds between 0 and 1800),
  default_increment_kg numeric(6,3) check (default_increment_kg > 0 and default_increment_kg <= 50),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index exercises_user_idx on public.exercises (user_id);
create trigger exercises_updated_at before update on public.exercises
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- training_splits / workout_days / planned_exercises
-- ---------------------------------------------------------------------------
create table public.training_splits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index training_splits_user_idx on public.training_splits (user_id);
create trigger training_splits_updated_at before update on public.training_splits
  for each row execute function public.set_updated_at();

create table public.workout_days (
  id uuid primary key default gen_random_uuid(),
  split_id uuid not null references public.training_splits (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index workout_days_user_idx on public.workout_days (user_id);
create index workout_days_split_idx on public.workout_days (split_id, sort_order);
create trigger workout_days_updated_at before update on public.workout_days
  for each row execute function public.set_updated_at();

create table public.planned_exercises (
  id uuid primary key default gen_random_uuid(),
  workout_day_id uuid not null references public.workout_days (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  exercise_id uuid not null references public.exercises (id) on delete restrict,
  sort_order integer not null default 0,
  target_sets integer not null default 3 check (target_sets between 1 and 20),
  min_reps integer not null default 8 check (min_reps between 1 and 100),
  max_reps integer not null default 12 check (max_reps between 1 and 100),
  progression_mode text not null default 'double' check (progression_mode in ('double', 'fixed', 'manual')),
  increment_kg numeric(6,3) not null default 2.5 check (increment_kg > 0 and increment_kg <= 50),
  rest_seconds integer not null default 120 check (rest_seconds between 0 and 1800),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (min_reps <= max_reps)
);
create index planned_exercises_user_idx on public.planned_exercises (user_id);
create index planned_exercises_day_idx on public.planned_exercises (workout_day_id, sort_order);
create trigger planned_exercises_updated_at before update on public.planned_exercises
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- workout_sessions / session_exercises / sets
-- IDs are client-generated UUIDs so offline writes can be retried idempotently.
-- ---------------------------------------------------------------------------
create table public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  split_id uuid references public.training_splits (id) on delete set null,
  workout_day_id uuid references public.workout_days (id) on delete set null,
  name text not null default 'Workout',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  notes text,
  status text not null default 'in_progress' check (status in ('in_progress', 'completed', 'abandoned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index workout_sessions_user_idx on public.workout_sessions (user_id, started_at desc);
create trigger workout_sessions_updated_at before update on public.workout_sessions
  for each row execute function public.set_updated_at();

create table public.session_exercises (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.workout_sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  exercise_id uuid not null references public.exercises (id) on delete restrict,
  sort_order integer not null default 0,
  -- Prescription copied at session start so history stays explainable.
  target_sets integer not null default 3,
  min_reps integer not null default 8,
  max_reps integer not null default 12,
  progression_mode text not null default 'double' check (progression_mode in ('double', 'fixed', 'manual')),
  increment_kg numeric(6,3) not null default 2.5,
  rest_seconds integer not null default 120,
  recommendation_snapshot jsonb,
  notes text,
  felt_hard boolean not null default false,
  hold_load boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'skipped', 'done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index session_exercises_user_ex_idx on public.session_exercises (user_id, exercise_id);
create index session_exercises_session_idx on public.session_exercises (session_id, sort_order);
create trigger session_exercises_updated_at before update on public.session_exercises
  for each row execute function public.set_updated_at();

create table public.sets (
  id uuid primary key default gen_random_uuid(),
  session_exercise_id uuid not null references public.session_exercises (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  set_number integer not null check (set_number between 1 and 100),
  weight_kg numeric(8,3) not null default 0 check (weight_kg between -500 and 2000),
  reps integer not null default 0 check (reps between 0 and 1000),
  set_type text not null default 'working' check (set_type in ('warmup', 'working', 'drop', 'partial', 'failure')),
  is_completed boolean not null default false,
  completed_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sets_user_idx on public.sets (user_id);
create index sets_session_exercise_idx on public.sets (session_exercise_id, set_number);
create trigger sets_updated_at before update on public.sets
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.exercises enable row level security;
alter table public.training_splits enable row level security;
alter table public.workout_days enable row level security;
alter table public.planned_exercises enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.session_exercises enable row level security;
alter table public.sets enable row level security;

-- profiles
create policy "profiles: read own" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "profiles: update own" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "profiles: insert own" on public.profiles for insert to authenticated with check (id = (select auth.uid()));

-- exercises: everyone signed in can read the built-in library; users manage their own.
create policy "exercises: read library and own" on public.exercises for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));
create policy "exercises: insert own" on public.exercises for insert to authenticated
  with check (user_id = (select auth.uid()) and is_custom);
create policy "exercises: update own" on public.exercises for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "exercises: delete own" on public.exercises for delete to authenticated
  using (user_id = (select auth.uid()));

-- training_splits
create policy "splits: all own" on public.training_splits for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- workout_days: parent split must also be owned
create policy "days: all own" on public.workout_days for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.training_splits s where s.id = split_id and s.user_id = (select auth.uid()))
  );

-- planned_exercises: parent day owned, exercise visible
create policy "planned: all own" on public.planned_exercises for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.workout_days d where d.id = workout_day_id and d.user_id = (select auth.uid()))
    and exists (select 1 from public.exercises e where e.id = exercise_id and (e.user_id is null or e.user_id = (select auth.uid())))
  );

-- workout_sessions
create policy "sessions: all own" on public.workout_sessions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (split_id is null or exists (select 1 from public.training_splits s where s.id = split_id and s.user_id = (select auth.uid())))
    and (workout_day_id is null or exists (select 1 from public.workout_days d where d.id = workout_day_id and d.user_id = (select auth.uid())))
  );

-- session_exercises
create policy "session_exercises: all own" on public.session_exercises for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.workout_sessions s where s.id = session_id and s.user_id = (select auth.uid()))
    and exists (select 1 from public.exercises e where e.id = exercise_id and (e.user_id is null or e.user_id = (select auth.uid())))
  );

-- sets
create policy "sets: all own" on public.sets for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.session_exercises se where se.id = session_exercise_id and se.user_id = (select auth.uid()))
  );

-- ---------------------------------------------------------------------------
-- Account deletion (no service-role key needed in the client)
-- ---------------------------------------------------------------------------
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;
  -- Children first: planned/session rows reference exercises with ON DELETE RESTRICT.
  delete from public.sets where user_id = uid;
  delete from public.session_exercises where user_id = uid;
  delete from public.workout_sessions where user_id = uid;
  delete from public.planned_exercises where user_id = uid;
  delete from public.workout_days where user_id = uid;
  delete from public.training_splits where user_id = uid;
  delete from public.exercises where user_id = uid;
  delete from public.profiles where id = uid;
  delete from auth.users where id = uid;
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
