-- Friends can see each other's plans (martyn): splits -> days -> exercises with sets x rep range.
-- Like everything friend-facing, no weights or increments: names, sets and reps only.
create or replace function public.friend_plans(p_friend uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'name', ts.name,
    'days', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', wd.name,
        'exercises', coalesce((
          select jsonb_agg(jsonb_build_object('name', e.name, 'sets', pe.target_sets, 'min_reps', pe.min_reps, 'max_reps', pe.max_reps,
                                              'cardio', e.cardio_metrics is not null) order by pe.sort_order, pe.created_at)
          from public.planned_exercises pe join public.exercises e on e.id = pe.exercise_id
          where pe.workout_day_id = wd.id), '[]'::jsonb)
      ) order by wd.sort_order, wd.created_at)
      from public.workout_days wd where wd.split_id = ts.id and wd.archived_at is null), '[]'::jsonb)
  ) order by ts.sort_order, ts.created_at), '[]'::jsonb)
  from public.training_splits ts
  where ts.user_id = p_friend and ts.archived_at is null
    and public._are_friends(auth.uid(), p_friend)
$$;
revoke all on function public.friend_plans(uuid) from public, anon;
grant execute on function public.friend_plans(uuid) to authenticated;
