-- Trainers follow a client's workout live, change weights and reps, and can discard it (martyn, 2026-12-22).
--
-- The client's phone owns the running workout: sets that aren't done yet exist only there, and it
-- keeps working offline. So the phone posts a snapshot while the workout screen is open, and the
-- trainer's changes queue up as edits that the phone picks up, applies and acknowledges.
-- Sets already saved on the server are changed straight away as well.
-- Both tables are reachable only through the functions below (RLS on, no policies).

create table if not exists public.live_workouts (
  session_id uuid primary key references public.workout_sessions (id) on delete cascade,
  snapshot jsonb not null check (pg_column_size(snapshot) < 262144),
  synced_at timestamptz not null default now()
);
alter table public.live_workouts enable row level security;
revoke all on public.live_workouts from anon, authenticated;

create table if not exists public.live_workout_edits (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.workout_sessions (id) on delete cascade,
  trainer_id uuid not null references auth.users (id) on delete cascade,
  set_id uuid not null,
  weight_kg numeric(8,3) check (weight_kg between -500 and 2000),
  reps integer check (reps between 1 and 1000),
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  check (weight_kg is not null or reps is not null)
);
create index if not exists live_workout_edits_pending_idx on public.live_workout_edits (session_id, id) where applied_at is null;
create index if not exists live_workout_edits_trainer_idx on public.live_workout_edits (trainer_id);
alter table public.live_workout_edits enable row level security;
revoke all on public.live_workout_edits from anon, authenticated;

-- Set when the trainer (not the client) threw the workout away.
alter table public.workout_sessions add column if not exists trainer_discarded_at timestamptz;

-- A phone that was offline when the trainer discarded still has writes queued that would reopen or
-- finish the workout. Keep it discarded instead of raising, which would block the phone's queue.
create or replace function public.keep_trainer_discard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.trainer_discarded_at is not null then
    new.status := 'abandoned';
    new.completed_at := old.completed_at;
    new.trainer_discarded_at := old.trainer_discarded_at;
  end if;
  return new;
end $$;
create trigger workout_sessions_keep_trainer_discard before update on public.workout_sessions
  for each row execute function public.keep_trainer_discard();

-- The snapshot and edits only matter while the workout is running.
create or replace function public.clear_live_workout() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.live_workouts where session_id = new.id;
  delete from public.live_workout_edits where session_id = new.id;
  return null;
end $$;
create trigger workout_sessions_clear_live after update on public.workout_sessions
  for each row when (old.status = 'in_progress' and new.status <> 'in_progress')
  execute function public.clear_live_workout();
revoke all on function public.keep_trainer_discard(), public.clear_live_workout() from public, anon, authenticated;

create or replace function public._pending_live_edits(p_session uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'set_id', e.set_id, 'weight_kg', e.weight_kg, 'reps', e.reps) order by e.id), '[]'::jsonb)
  from public.live_workout_edits e
  where e.session_id = p_session and e.applied_at is null
$$;
revoke all on function public._pending_live_edits(uuid) from public, anon, authenticated;

-- Client's phone, every few seconds: acknowledge edits up to p_ack, post what changed (null = nothing),
-- and get the trainer's new edits. watching = false means there is no trainer, so the phone stops asking.
create or replace function public.sync_live_workout(p_session uuid, p_ack bigint default 0, p_snapshot jsonb default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_session public.workout_sessions;
begin
  if not exists (select 1 from public.trainer_clients where client_id = auth.uid()) then
    return jsonb_build_object('watching', false, 'discarded', false, 'edits', '[]'::jsonb);
  end if;
  -- The row lock keeps edits and acknowledgements in order.
  select * into v_session from public.workout_sessions where id = p_session and user_id = auth.uid() for update;
  if v_session.status = 'in_progress' then
    update public.live_workout_edits set applied_at = now()
    where session_id = p_session and applied_at is null and id <= p_ack;
    if p_snapshot is null then
      update public.live_workouts set synced_at = now() where session_id = p_session;
    else
      insert into public.live_workouts (session_id, snapshot) values (p_session, p_snapshot)
      on conflict (session_id) do update set snapshot = excluded.snapshot, synced_at = now();
    end if;
  end if;
  return jsonb_build_object(
    'watching', true,
    -- False when the workout hasn't reached the server yet (started offline): send the snapshot again.
    'stored', coalesce(v_session.status = 'in_progress', false),
    'discarded', v_session.trainer_discarded_at is not null,
    'edits', public._pending_live_edits(p_session)
  );
end $$;

-- Trainer: the client's running workout, or null. Without a snapshot (older app version, or not
-- posted yet) it is built from the sets saved so far.
create or replace function public.trainer_live_workout(p_client uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_session public.workout_sessions;
  v_live public.live_workouts;
begin
  if not exists (select 1 from public.trainer_clients where trainer_id = auth.uid() and client_id = p_client) then
    raise exception 'Not your client.' using errcode = '42501';
  end if;
  select * into v_session from public.workout_sessions
  where user_id = p_client and status = 'in_progress' and started_at > now() - interval '6 hours'
  order by started_at desc limit 1;
  if not found then
    return null;
  end if;
  select * into v_live from public.live_workouts where session_id = v_session.id;
  return jsonb_build_object(
    'session_id', v_session.id,
    'name', v_session.name,
    'synced_at', v_live.synced_at,
    'edits', public._pending_live_edits(v_session.id),
    'snapshot', coalesce(v_live.snapshot, jsonb_build_object('current', 0, 'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', se.id, 'name', e.name, 'reps_only', e.reps_only, 'cardio_metrics', e.cardio_metrics,
        'increment_kg', se.increment_kg, 'status', se.status,
        'sets', (select coalesce(jsonb_agg(to_jsonb(s) order by s.set_number), '[]'::jsonb) from public.sets s where s.session_exercise_id = se.id)
      ) order by se.sort_order), '[]'::jsonb)
      from public.session_exercises se join public.exercises e on e.id = se.exercise_id
      where se.session_id = v_session.id
    )))
  );
end $$;

-- Locks and returns nothing if p_session is a running workout of one of the caller's clients; raises otherwise.
create or replace function public._lock_client_live_session(p_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  select ws.status into v_status
  from public.workout_sessions ws
  where ws.id = p_session
    and ws.user_id in (select tc.client_id from public.trainer_clients tc where tc.trainer_id = auth.uid())
  for update;
  if not found then
    raise exception 'Not your client.' using errcode = '42501';
  end if;
  if v_status <> 'in_progress' then
    raise exception 'This workout has already ended.' using errcode = '55000';
  end if;
end $$;
revoke all on function public._lock_client_live_session(uuid) from public, anon, authenticated;

-- Trainer: change sets. p_edits = [{"set_id": uuid, "weight_kg": number|null, "reps": int|null}, ...]
create or replace function public.trainer_edit_live_sets(p_session uuid, p_edits jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public._lock_client_live_session(p_session);
  if jsonb_typeof(p_edits) <> 'array' or jsonb_array_length(p_edits) > 100 then
    raise exception 'Too many changes at once.' using errcode = '22023';
  end if;
  insert into public.live_workout_edits (session_id, trainer_id, set_id, weight_kg, reps)
  select p_session, auth.uid(), x.set_id, x.weight_kg, x.reps
  from jsonb_to_recordset(p_edits) as x (set_id uuid, weight_kg numeric, reps integer);
  update public.sets s
  set weight_kg = coalesce(x.weight_kg, s.weight_kg), reps = coalesce(x.reps, s.reps)
  from jsonb_to_recordset(p_edits) as x (set_id uuid, weight_kg numeric, reps integer), public.session_exercises se
  where s.id = x.set_id and se.id = s.session_exercise_id and se.session_id = p_session;
end $$;

-- Trainer: throw the whole workout away.
create or replace function public.trainer_discard_live_workout(p_session uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public._lock_client_live_session(p_session);
  update public.workout_sessions
  set status = 'abandoned', completed_at = now(), trainer_discarded_at = now()
  where id = p_session;
end $$;

revoke all on function public.sync_live_workout(uuid, bigint, jsonb), public.trainer_live_workout(uuid),
  public.trainer_edit_live_sets(uuid, jsonb), public.trainer_discard_live_workout(uuid) from public, anon;
grant execute on function public.sync_live_workout(uuid, bigint, jsonb), public.trainer_live_workout(uuid),
  public.trainer_edit_live_sets(uuid, jsonb), public.trainer_discard_live_workout(uuid) to authenticated;
