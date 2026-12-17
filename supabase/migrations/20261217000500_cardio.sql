-- Cardio (martyn): incline walk, stairmaster, running, etc.
-- A cardio exercise has cardio_metrics (which machine numbers to log besides time);
-- each logged "set" is one bout with a duration plus those numbers. Weight/reps stay 0.
alter table public.exercises add column if not exists cardio_metrics text[]
  check (cardio_metrics is null or cardio_metrics <@ array['distance','speed','incline','level']::text[]);

alter table public.sets
  add column if not exists duration_sec integer check (duration_sec between 0 and 86400),
  add column if not exists distance_km numeric(6,2) check (distance_km between 0 and 1000),
  add column if not exists speed_kmh numeric(4,1) check (speed_kmh between 0 and 60),
  add column if not exists incline_pct numeric(4,1) check (incline_pct between -10 and 40),
  add column if not exists level numeric(4,1) check (level between 0 and 100);

insert into public.exercises (user_id, name, muscle_groups, equipment, movement_type, is_custom, is_bodyweight, reps_only, cardio_metrics, instructions)
select null, v.name, '{"cardio"}', v.equipment, 'other', false, false, false, v.metrics, v.how
from (values
  ('Incline Walk', 'machine', array['speed','incline'], 'Treadmill walk on an incline. Log minutes, speed (km/h) and incline (%).'),
  ('Stairmaster', 'machine', array['level'], 'Stair climber. Log minutes and level.'),
  ('Treadmill Run', 'machine', array['distance','speed'], 'Log minutes, distance (km) and speed (km/h).'),
  ('Outdoor Run', 'none', array['distance'], 'Log minutes and distance (km).'),
  ('Outdoor Walk', 'none', array['distance'], 'Log minutes and distance (km).'),
  ('Stationary Bike', 'machine', array['level','distance'], 'Log minutes, level and distance (km).'),
  ('Rowing Machine', 'machine', array['distance'], 'Log minutes and distance (km).'),
  ('Elliptical', 'machine', array['level'], 'Log minutes and level.')
) as v(name, equipment, metrics, how)
where not exists (select 1 from public.exercises e where e.user_id is null and e.name = v.name);

-- Friends see cardio as minutes (no weights are ever exposed).
create or replace function public.friend_workouts(p_friend uuid, p_limit int default 20)
returns table (session_id uuid, name text, started_at timestamptz, completed_at timestamptz, exercises jsonb)
language sql stable security definer set search_path = '' as $$
  select ws.id, ws.name, ws.started_at, ws.completed_at,
    coalesce((
      select jsonb_agg(jsonb_build_object('name', e.name, 'reps', r.reps, 'minutes', r.minutes) order by se.sort_order)
      from public.session_exercises se
      join public.exercises e on e.id = se.exercise_id
      cross join lateral (
        select coalesce(jsonb_agg(s.reps order by s.set_number) filter (where e.cardio_metrics is null), '[]'::jsonb) as reps,
               case when e.cardio_metrics is not null then round(coalesce(sum(s.duration_sec), 0) / 60.0)::int end as minutes,
               count(*) as n
        from public.sets s
        where s.session_exercise_id = se.id and s.is_completed and s.set_type <> 'warmup'
      ) r
      where se.session_id = ws.id and r.n > 0
    ), '[]'::jsonb)
  from public.workout_sessions ws
  where ws.user_id = p_friend
    and ws.status = 'completed'
    and exists (
      select 1 from public.friendships f
      where f.status = 'accepted'
        and ((f.requester = auth.uid() and f.addressee = p_friend) or (f.addressee = auth.uid() and f.requester = p_friend))
    )
  order by ws.started_at desc
  limit least(greatest(p_limit, 1), 100)
$$;
