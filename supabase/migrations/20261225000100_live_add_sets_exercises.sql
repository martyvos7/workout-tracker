-- Trainers can add sets and exercises to a client's running workout, and see its targets (martyn, 2026-12-25).
-- An edit is now one of:
--   set_id                 change that set's weight and/or reps
--   set_id + item_id       add a new set, with that id, to the exercise item_id (a session_exercises id)
--   exercise_id            add this exercise at the end; the phone works out its sets and targets
-- App versions from before this skip the two new kinds.

alter table public.live_workout_edits
  add column if not exists item_id uuid,
  add column if not exists exercise_id uuid references public.exercises (id) on delete cascade,
  alter column set_id drop not null,
  drop constraint if exists live_workout_edits_check,
  drop constraint if exists live_workout_edits_kind;
alter table public.live_workout_edits add constraint live_workout_edits_kind check (
  case
    when exercise_id is not null then set_id is null and item_id is null
    when item_id is not null then set_id is not null and weight_kg is not null and reps is not null
    else set_id is not null and (weight_kg is not null or reps is not null)
  end
);
create index if not exists live_workout_edits_exercise_idx on public.live_workout_edits (exercise_id) where exercise_id is not null;

create or replace function public._pending_live_edits(p_session uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'set_id', e.set_id, 'weight_kg', e.weight_kg, 'reps', e.reps,
    'item_id', e.item_id, 'exercise_id', e.exercise_id, 'exercise_name', x.name
  ) order by e.id), '[]'::jsonb)
  from public.live_workout_edits e
  left join public.exercises x on x.id = e.exercise_id
  where e.session_id = p_session and e.applied_at is null
$$;

-- Same as before, plus the exercise ids and targets when there is no snapshot from the phone.
create or replace function public.trainer_live_workout(p_client uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_session public.workout_sessions;
  v_live public.live_workouts;
begin
  if not exists (select 1 from public._active_trainer_clients where trainer_id = auth.uid() and client_id = p_client) then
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
        'id', se.id, 'exercise_id', se.exercise_id, 'name', e.name, 'reps_only', e.reps_only, 'cardio_metrics', e.cardio_metrics,
        'increment_kg', se.increment_kg, 'status', se.status,
        'target', jsonb_build_object(
          'sets', coalesce(se.recommendation_snapshot -> 'targets', '[]'::jsonb),
          'target_sets', se.target_sets, 'min_reps', se.min_reps, 'max_reps', se.max_reps,
          'progression_mode', se.progression_mode, 'focus', se.focus
        ),
        'sets', (select coalesce(jsonb_agg(to_jsonb(s) order by s.set_number), '[]'::jsonb) from public.sets s where s.session_exercise_id = se.id)
      ) order by se.sort_order), '[]'::jsonb)
      from public.session_exercises se join public.exercises e on e.id = se.exercise_id
      where se.session_id = v_session.id
    )))
  );
end $$;

-- p_edits = [{"set_id", "weight_kg", "reps", "item_id", "exercise_id"}, ...], see the top of this file.
create or replace function public.trainer_edit_live_sets(p_session uuid, p_edits jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public._lock_client_live_session(p_session);
  if jsonb_typeof(p_edits) <> 'array' or jsonb_array_length(p_edits) > 100 then
    raise exception 'Too many changes at once.' using errcode = '22023';
  end if;
  -- Only exercises the client can use: the library and their own.
  if exists (
    select 1 from jsonb_to_recordset(p_edits) as x (exercise_id uuid)
    where x.exercise_id is not null and not exists (
      select 1 from public.exercises e join public.workout_sessions ws on ws.id = p_session
      where e.id = x.exercise_id and (e.user_id is null or e.user_id = ws.user_id)
    )
  ) then
    raise exception 'This client can''t use that exercise.' using errcode = '42501';
  end if;
  insert into public.live_workout_edits (session_id, trainer_id, set_id, weight_kg, reps, item_id, exercise_id)
  select p_session, auth.uid(), x.set_id, x.weight_kg, x.reps, x.item_id, x.exercise_id
  from jsonb_to_recordset(p_edits) as x (set_id uuid, weight_kg numeric, reps integer, item_id uuid, exercise_id uuid);
  update public.sets s
  set weight_kg = coalesce(x.weight_kg, s.weight_kg), reps = coalesce(x.reps, s.reps)
  from jsonb_to_recordset(p_edits) as x (set_id uuid, weight_kg numeric, reps integer), public.session_exercises se
  where s.id = x.set_id and se.id = s.session_exercise_id and se.session_id = p_session;
end $$;
