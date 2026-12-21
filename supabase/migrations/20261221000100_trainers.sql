-- Trainers and clients (martyn, 2026-12-21).
-- A trainer creates username + password accounts for clients (or is linked to one by an admin),
-- then sees and edits the client's plan, history (weights included) and progress.
-- profiles.trainer_mode switches the app between Trainer mode (clients) and Personal mode (own workouts).
-- Access is granted only through trainer_clients links: no link, no access. A client sees who
-- their trainer is in Settings and can remove them; either side can end the link.

alter table public.profiles
  add column if not exists trainer_mode boolean not null default false;

create table if not exists public.trainer_clients (
  trainer_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (trainer_id, client_id),
  -- One trainer per client.
  unique (client_id),
  check (trainer_id <> client_id)
);
alter table public.trainer_clients enable row level security;

create policy "trainer_clients: read own links" on public.trainer_clients for select to authenticated
  using (trainer_id = (select auth.uid()) or client_id = (select auth.uid()));
-- Either side can end the link. Links are only created by trainer_create_client (or an admin).
create policy "trainer_clients: delete own links" on public.trainer_clients for delete to authenticated
  using (trainer_id = (select auth.uid()) or client_id = (select auth.uid()));

-- The caller's clients. Security definer so policies can use it without recursing through RLS.
create or replace function public.my_client_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select client_id from public.trainer_clients where trainer_id = auth.uid()
$$;
revoke all on function public.my_client_ids() from public, anon;
grant execute on function public.my_client_ids() to authenticated;

-- ---------------------------------------------------------------------------
-- Extra (permissive) policies: a trainer can work on a linked client's rows.
-- Children must belong to the same client as the row itself.
-- ---------------------------------------------------------------------------
create policy "profiles: trainer reads client" on public.profiles for select to authenticated
  using (id in (select public.my_client_ids()));

create policy "exercises: trainer reads client customs" on public.exercises for select to authenticated
  using (user_id in (select public.my_client_ids()));

create policy "splits: trainer manages client" on public.training_splits for all to authenticated
  using (user_id in (select public.my_client_ids()))
  with check (user_id in (select public.my_client_ids()));

create policy "days: trainer manages client" on public.workout_days for all to authenticated
  using (user_id in (select public.my_client_ids()))
  with check (
    user_id in (select public.my_client_ids())
    and exists (select 1 from public.training_splits s where s.id = split_id and s.user_id = workout_days.user_id)
  );

create policy "planned: trainer manages client" on public.planned_exercises for all to authenticated
  using (user_id in (select public.my_client_ids()))
  with check (
    user_id in (select public.my_client_ids())
    and exists (select 1 from public.workout_days d where d.id = workout_day_id and d.user_id = planned_exercises.user_id)
    and exists (select 1 from public.exercises e where e.id = exercise_id and (e.user_id is null or e.user_id = planned_exercises.user_id))
  );

create policy "sessions: trainer manages client" on public.workout_sessions for all to authenticated
  using (user_id in (select public.my_client_ids()))
  with check (
    user_id in (select public.my_client_ids())
    and (split_id is null or exists (select 1 from public.training_splits s where s.id = split_id and s.user_id = workout_sessions.user_id))
    and (workout_day_id is null or exists (select 1 from public.workout_days d where d.id = workout_day_id and d.user_id = workout_sessions.user_id))
  );

create policy "session_exercises: trainer manages client" on public.session_exercises for all to authenticated
  using (user_id in (select public.my_client_ids()))
  with check (
    user_id in (select public.my_client_ids())
    and exists (select 1 from public.workout_sessions s where s.id = session_id and s.user_id = session_exercises.user_id)
    and exists (select 1 from public.exercises e where e.id = exercise_id and (e.user_id is null or e.user_id = session_exercises.user_id))
  );

create policy "sets: trainer manages client" on public.sets for all to authenticated
  using (user_id in (select public.my_client_ids()))
  with check (
    user_id in (select public.my_client_ids())
    and exists (select 1 from public.session_exercises se where se.id = session_exercise_id and se.user_id = sets.user_id)
  );

-- ---------------------------------------------------------------------------
-- Create a client account (username + password, same rules as sign-up) and link it.
-- ---------------------------------------------------------------------------
create or replace function public.trainer_create_client(p_username text, p_password text, p_gender text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_trainer uuid := auth.uid();
  v_username text := lower(trim(p_username));
  v_email text;
  v_id uuid := gen_random_uuid();
  v_recent int;
begin
  if v_trainer is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if v_username !~ '^[a-z0-9][a-z0-9_.-]{2,23}$' then
    raise exception 'Username must be 3–24 characters: letters, numbers, dot, dash or underscore.' using errcode = '22023';
  end if;
  if p_password is null or char_length(p_password) < 1 or char_length(p_password) > 72 then
    raise exception 'Password must be 1–72 characters.' using errcode = '22023';
  end if;
  if p_gender is not null and p_gender not in ('male', 'female') then
    raise exception 'Unknown body model.' using errcode = '22023';
  end if;
  if (select count(*) from public.trainer_clients where trainer_id = v_trainer) >= 200 then
    raise exception 'Client limit reached.' using errcode = '53400';
  end if;
  select count(*) into v_recent from auth.users where created_at > now() - interval '10 minutes';
  if v_recent >= 30 then
    raise exception 'Too many new accounts right now. Try again in a few minutes.' using errcode = '53400';
  end if;

  v_email := v_username || '@users.workout-tracker.invalid';
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'That username is taken.' using errcode = '23505';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('display_name', v_username, 'username', v_username),
    now(), now(), '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (
    gen_random_uuid(), v_id, v_id::text,
    jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
    'email', now(), now(), now()
  );

  -- Profile row comes from the on_auth_user_created trigger.
  if p_gender is not null then
    update public.profiles set gender = p_gender where id = v_id;
  end if;
  insert into public.trainer_clients (trainer_id, client_id) values (v_trainer, v_id);
  return v_id;
end $$;
revoke all on function public.trainer_create_client(text, text, text) from public, anon;
grant execute on function public.trainer_create_client(text, text, text) to authenticated;

-- There is no password reset in the app, so a trainer can set a new one for their client.
create or replace function public.trainer_set_client_password(p_client uuid, p_password text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.trainer_clients where trainer_id = auth.uid() and client_id = p_client) then
    raise exception 'Not your client.' using errcode = '42501';
  end if;
  if p_password is null or char_length(p_password) < 1 or char_length(p_password) > 72 then
    raise exception 'Password must be 1–72 characters.' using errcode = '22023';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = p_client;
end $$;
revoke all on function public.trainer_set_client_password(uuid, text) from public, anon;
grant execute on function public.trainer_set_client_password(uuid, text) to authenticated;

-- The trainer's client list with a quick activity summary.
create or replace function public.trainer_clients_overview()
returns table (
  client_id uuid, username text, gender text, avatar_url text, linked_at timestamptz,
  last_workout_at timestamptz, workouts_7d int, workouts_28d int, live_since timestamptz
)
language sql stable security definer set search_path = '' as $$
  select tc.client_id,
    coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)),
    p.gender, p.avatar_url, tc.created_at,
    (select max(coalesce(ws.completed_at, ws.started_at)) from public.workout_sessions ws
      where ws.user_id = tc.client_id and ws.status = 'completed'),
    (select count(*)::int from public.workout_sessions ws
      where ws.user_id = tc.client_id and ws.status = 'completed' and ws.started_at > now() - interval '7 days'),
    (select count(*)::int from public.workout_sessions ws
      where ws.user_id = tc.client_id and ws.status = 'completed' and ws.started_at > now() - interval '28 days'),
    (select max(ws.started_at) from public.workout_sessions ws
      where ws.user_id = tc.client_id and ws.status = 'in_progress' and ws.started_at > now() - interval '6 hours')
  from public.trainer_clients tc
  join auth.users u on u.id = tc.client_id
  left join public.profiles p on p.id = tc.client_id
  where tc.trainer_id = auth.uid()
  order by 2
$$;
revoke all on function public.trainer_clients_overview() from public, anon;
grant execute on function public.trainer_clients_overview() to authenticated;

-- For a client: who their trainer is (shown in Settings).
create or replace function public.my_trainer()
returns table (trainer_id uuid, username text, linked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select tc.trainer_id, coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)), tc.created_at
  from public.trainer_clients tc
  join auth.users u on u.id = tc.trainer_id
  where tc.client_id = auth.uid()
$$;
revoke all on function public.my_trainer() from public, anon;
grant execute on function public.my_trainer() to authenticated;

-- PR badges for a client's workouts (same as my_prs, for the trainer).
create or replace function public.trainer_client_prs(p_client uuid)
returns table (session_id uuid, exercise_id uuid)
language sql stable security definer set search_path = '' as $$
  select p.* from public._pr_flags(p_client) p
  where exists (select 1 from public.trainer_clients where trainer_id = auth.uid() and client_id = p_client)
$$;
revoke all on function public.trainer_client_prs(uuid) from public, anon;
grant execute on function public.trainer_client_prs(uuid) to authenticated;
