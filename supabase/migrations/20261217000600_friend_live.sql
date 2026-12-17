-- Live workouts for friends (martyn): see what a friend is doing right now.
-- Same privacy rule as friend_workouts: exercise names, reps and cardio minutes only, never weights.
create or replace function public.friend_live_workout(p_friend uuid)
returns table (session_id uuid, name text, started_at timestamptz, exercises jsonb)
language sql stable security definer set search_path = '' as $$
  select ws.id, ws.name, ws.started_at,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', e.name,
        'reps', r.reps,
        'minutes', r.minutes,
        'target_sets', se.target_sets,
        'skipped', se.status = 'skipped'
      ) order by se.sort_order)
      from public.session_exercises se
      join public.exercises e on e.id = se.exercise_id
      cross join lateral (
        select coalesce(jsonb_agg(s.reps order by s.set_number) filter (where e.cardio_metrics is null), '[]'::jsonb) as reps,
               case when e.cardio_metrics is not null then round(coalesce(sum(s.duration_sec), 0) / 60.0)::int end as minutes
        from public.sets s
        where s.session_exercise_id = se.id and s.is_completed and s.set_type <> 'warmup'
      ) r
      where se.session_id = ws.id
    ), '[]'::jsonb)
  from public.workout_sessions ws
  where ws.user_id = p_friend
    and ws.status = 'in_progress'
    and ws.started_at > now() - interval '6 hours'
    and public._are_friends(auth.uid(), p_friend)
  order by ws.started_at desc
  limit 1
$$;

-- Which of my friends are training right now (for the "Live" badge on the friends list).
create or replace function public.friends_live()
returns table (friend_id uuid, name text, started_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select distinct on (ws.user_id) ws.user_id, ws.name, ws.started_at
  from public.workout_sessions ws
  where ws.status = 'in_progress'
    and ws.started_at > now() - interval '6 hours'
    and ws.user_id <> auth.uid()
    and public._are_friends(auth.uid(), ws.user_id)
  order by ws.user_id, ws.started_at desc
$$;

revoke all on function public.friend_live_workout(uuid), public.friends_live() from public, anon;
grant execute on function public.friend_live_workout(uuid), public.friends_live() to authenticated;
