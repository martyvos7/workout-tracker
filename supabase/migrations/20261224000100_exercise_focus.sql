-- Strength or hypertrophy, per exercise in the plan. The workout copies it, so "last time" can mean
-- the last time the exercise was done the same way. Everything logged so far counts as hypertrophy.
alter table public.planned_exercises
  add column focus text not null default 'hypertrophy' check (focus in ('hypertrophy', 'strength'));
alter table public.session_exercises
  add column focus text not null default 'hypertrophy' check (focus in ('hypertrophy', 'strength'));

-- Templates keep the focus too. Only the focus lines are new.
create or replace function public.assign_template(p_template uuid, p_client uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_trainer uuid := auth.uid();
  v_tpl public.program_templates;
  v_split uuid;
  v_day uuid;
  v_day_json jsonb;
  v_day_no int;
  v_x jsonb;
  v_x_no int;
  v_ex public.exercises;
  v_ex_id uuid;
  v_min int;
  v_max int;
  v_mode text;
  v_inc numeric;
  v_cue text;
begin
  if v_trainer is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = v_trainer and is_trainer) then
    raise exception 'Only trainer accounts can assign templates.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.trainer_clients where trainer_id = v_trainer and client_id = p_client) then
    raise exception 'Not your client.' using errcode = '42501';
  end if;
  select * into v_tpl from public.program_templates where id = p_template and trainer_id = v_trainer;
  if not found then
    raise exception 'Template not found.' using errcode = 'P0002';
  end if;

  insert into public.training_splits (user_id, name, sort_order)
  values (
    p_client,
    left(coalesce(nullif(trim(v_tpl.data ->> 'split_name'), ''), v_tpl.name), 80),
    coalesce((select max(sort_order) + 1 from public.training_splits where user_id = p_client), 0)
  )
  returning id into v_split;

  for v_day_json, v_day_no in
    select d, n from jsonb_array_elements(v_tpl.data -> 'days') with ordinality as t(d, n) where n <= 14
  loop
    insert into public.workout_days (split_id, user_id, name, sort_order)
    values (v_split, p_client, left(coalesce(nullif(trim(v_day_json ->> 'name'), ''), 'Day ' || v_day_no), 80), v_day_no - 1)
    returning id into v_day;

    if jsonb_typeof(v_day_json -> 'exercises') <> 'array' then
      continue;
    end if;
    for v_x, v_x_no in
      select e, n from jsonb_array_elements(v_day_json -> 'exercises') with ordinality as t(e, n) where n <= 40
    loop
      if coalesce(v_x ->> 'exercise_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        continue;
      end if;
      select * into v_ex from public.exercises where id = (v_x ->> 'exercise_id')::uuid;
      if not found then
        continue;
      end if;
      if v_ex.user_id is null or v_ex.user_id = p_client then
        v_ex_id := v_ex.id;
      elsif v_ex.user_id = v_trainer or v_ex.user_id in (select client_id from public.trainer_clients where trainer_id = v_trainer) then
        select id into v_ex_id from public.exercises
          where user_id = p_client and archived_at is null and lower(name) = lower(v_ex.name)
          order by created_at limit 1;
        if v_ex_id is null then
          insert into public.exercises (
            user_id, name, muscle_groups, equipment, movement_type, is_custom, is_bodyweight, reps_only,
            cardio_metrics, instructions, default_rest_seconds, default_increment_kg, video_url
          ) values (
            p_client, v_ex.name, v_ex.muscle_groups, v_ex.equipment, v_ex.movement_type, true, v_ex.is_bodyweight, v_ex.reps_only,
            v_ex.cardio_metrics, v_ex.instructions, v_ex.default_rest_seconds, v_ex.default_increment_kg, v_ex.video_url
          ) returning id into v_ex_id;
        end if;
      else
        continue;
      end if;

      v_min := least(greatest(coalesce((v_x ->> 'min_reps')::numeric::int, 8), 1), 100);
      v_max := least(greatest(coalesce((v_x ->> 'max_reps')::numeric::int, v_min), v_min), 100);
      v_mode := coalesce(v_x ->> 'progression_mode', 'double');
      if v_mode not in ('double', 'fixed', 'manual') then
        v_mode := 'double';
      end if;
      v_inc := coalesce((v_x ->> 'increment_kg')::numeric, 2.5);
      if v_inc <= 0 or v_inc > 50 then
        v_inc := 2.5;
      end if;
      v_cue := nullif(left(trim(coalesce(v_x ->> 'coach_cue', '')), 280), '');

      insert into public.planned_exercises (
        workout_day_id, user_id, exercise_id, sort_order, target_sets, min_reps, max_reps,
        progression_mode, increment_kg, rest_seconds, coach_cue, focus
      ) values (
        v_day, p_client, v_ex_id, v_x_no - 1,
        least(greatest(coalesce((v_x ->> 'target_sets')::numeric::int, 3), 1), 20),
        v_min, v_max, v_mode, v_inc,
        least(greatest(coalesce((v_x ->> 'rest_seconds')::numeric::int, 120), 0), 1800),
        v_cue,
        case when v_x ->> 'focus' = 'strength' then 'strength' else 'hypertrophy' end
      );
      v_ex_id := null;
    end loop;
  end loop;
  return v_split;
end $$;
revoke all on function public.assign_template(uuid, uuid) from public, anon;
grant execute on function public.assign_template(uuid, uuid) to authenticated;
