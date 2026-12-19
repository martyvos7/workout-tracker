-- New PR badges (martyn): History shows "New PR" on workouts/exercises that set a record, and
-- friends see the badge too (never the weight). A PR = beat every earlier completed workout on
-- that exercise: heavier top weight, or better estimated 1RM (Epley, 1-12 reps), or for
-- bodyweight/reps-only lifts more reps in a set. First time doing a lift isn't a PR. Cardio has none.
create or replace function public._pr_flags(p_user uuid)
returns table (session_id uuid, exercise_id uuid)
language sql stable security definer set search_path = '' as $$
  with per as (
    select ws.id as sid, ws.started_at, se.exercise_id as ex,
      max(s.weight_kg) as mw,
      max(case when s.weight_kg > 0 and s.reps between 1 and 12
               then case when s.reps = 1 then s.weight_kg else s.weight_kg * (1 + s.reps / 30.0) end end) as be,
      max(s.reps) as mr
    from public.workout_sessions ws
    join public.session_exercises se on se.session_id = ws.id
    join public.exercises e on e.id = se.exercise_id and e.cardio_metrics is null
    join public.sets s on s.session_exercise_id = se.id and s.is_completed and s.set_type <> 'warmup' and s.reps > 0
    where ws.user_id = p_user and ws.status = 'completed'
    group by ws.id, ws.started_at, se.exercise_id
  ), w as (
    select per.*, max(mw) over p as pmw, max(be) over p as pbe, max(mr) over p as pmr, count(*) over p as pn
    from per
    window p as (partition by ex order by started_at, sid rows between unbounded preceding and 1 preceding)
  )
  select sid, ex from w
  where pn > 0 and (
    (mw > 0 and mw > pmw)
    or (pbe > 0 and be > pbe + 0.01)
    or (mw <= 0 and coalesce(pmw, 0) <= 0 and mr > pmr)
  )
$$;
revoke all on function public._pr_flags(uuid) from public, anon, authenticated;

-- My own PRs: which exercises in which of my workouts set a record.
create or replace function public.my_prs()
returns table (session_id uuid, exercise_id uuid)
language sql stable security definer set search_path = '' as $$
  select * from public._pr_flags(auth.uid())
$$;
revoke all on function public.my_prs() from public, anon;
grant execute on function public.my_prs() to authenticated;

-- friend_workouts + a "pr" flag per exercise. Still names, reps and cardio minutes only.
create or replace function public.friend_workouts(p_friend uuid, p_limit int default 20)
returns table (session_id uuid, name text, started_at timestamptz, completed_at timestamptz, exercises jsonb)
language sql stable security definer set search_path = '' as $$
  with ok as (
    select exists (
      select 1 from public.friendships f
      where f.status = 'accepted'
        and ((f.requester = auth.uid() and f.addressee = p_friend) or (f.addressee = auth.uid() and f.requester = p_friend))
    ) as yes
  ), prs as (
    select p.session_id, p.exercise_id from ok, public._pr_flags(p_friend) p where ok.yes
  )
  select ws.id, ws.name, ws.started_at, ws.completed_at,
    coalesce((
      select jsonb_agg(jsonb_build_object('name', e.name, 'reps', r.reps, 'minutes', r.minutes,
               'pr', exists (select 1 from prs where prs.session_id = ws.id and prs.exercise_id = se.exercise_id)) order by se.sort_order)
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
  from public.workout_sessions ws, ok
  where ws.user_id = p_friend
    and ws.status = 'completed'
    and ok.yes
  order by ws.started_at desc
  limit least(greatest(p_limit, 1), 100)
$$;
