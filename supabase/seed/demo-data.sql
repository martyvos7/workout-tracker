-- Demo account with ~9 weeks of realistic training on martyn's PPL UL split (Push/Pull/Legs/A&A/Upper/Lower), for testing.
-- Login: username "demo", password "demo1234". Safe to re-run: it wipes and rebuilds ONLY the demo account's data.
-- Run in the Supabase SQL editor (or psql) as the postgres role.
do $$
declare
  v_uid uuid;
  v_split uuid;
  v_days uuid[] := array[]::uuid[];
  v_day uuid;
  v_sess uuid;
  v_se uuid;
  v_n int := 42;                       -- sessions
  v_i int;
  v_s int;
  v_date timestamptz;
  r record;
  v_reps int[];
  v_bad boolean;
  v_set_no int;
  v_weak int;
  v_thresh int;
  v_dayname text;
begin
  perform setseed(0.42);

  select id into v_uid from auth.users where email = 'demo@users.workout-tracker.invalid';
  if v_uid is null then
    perform public.sign_up_with_username('demo', 'demo1234');
    select id into v_uid from auth.users where email = 'demo@users.workout-tracker.invalid';
  end if;

  -- Wipe the demo account's data only.
  delete from public.workout_sessions where user_id = v_uid;
  delete from public.training_splits where user_id = v_uid;
  delete from public.exercises where user_id = v_uid;
  update public.profiles set display_name = 'demo', preferred_units = 'kg', progression_style = 'push' where id = v_uid;

  insert into public.training_splits (user_id, name) values (v_uid, 'PPL UL') returning id into v_split;
  foreach v_dayname in array array['PUSH', 'PULL', 'LEGS', 'A&A', 'UPPER', 'LOWER'] loop
    insert into public.workout_days (split_id, user_id, name, sort_order)
    values (v_split, v_uid, v_dayname, coalesce(array_length(v_days, 1), 0)) returning id into v_day;
    v_days := v_days || v_day;
  end loop;

  -- Planned exercises: (day, order, name, sets, min, max, increment, rest, start weight)
  create temp table demo_plan (day int, ord int, name text, sets int, mn int, mx int, inc numeric, rest int, w numeric, small boolean, pe uuid, reps int[]) on commit drop;
  insert into demo_plan (day, ord, name, sets, mn, mx, inc, rest, w, small) values
    (1, 0, 'Incline Barbell Bench Press', 3, 5, 8, 2.5, 150, 60, false),
    (1, 1, 'Cable Fly', 3, 8, 12, 1.25, 90, 12.5, true),
    (1, 2, 'Machine Chest Press', 3, 8, 10, 2.5, 150, 60, false),
    (1, 3, 'Machine Shoulder Press', 3, 8, 12, 2.5, 90, 40, false),
    (1, 4, 'Lateral Raise', 3, 8, 12, 1, 90, 8, true),
    (1, 5, 'Triceps Pushdown', 3, 8, 12, 1.25, 90, 22.5, true),
    (2, 0, 'Lat Pulldown', 3, 8, 12, 2.5, 90, 55, false),
    (2, 1, 'Chest-Supported Row', 3, 8, 12, 2.5, 90, 50, false),
    (2, 2, 'Preacher Curl', 3, 8, 12, 1.25, 90, 20, true),
    (2, 3, 'Rear Delt Fly', 3, 8, 12, 1, 90, 6, true),
    (2, 4, 'Hammer Curl', 3, 8, 12, 1, 90, 12, true),
    (3, 0, 'Hip Abduction Machine', 2, 15, 20, 2.5, 90, 50, true),
    (3, 1, 'Hack Squat', 3, 8, 12, 5, 90, 80, false),
    (3, 2, 'Leg Extension', 6, 8, 12, 2.5, 90, 40, false),
    (3, 3, 'Seated Leg Curl', 3, 8, 12, 2.5, 90, 40, false),
    (3, 4, 'Standing Calf Raise', 3, 8, 12, 2.5, 90, 60, true),
    (4, 0, 'Dumbbell Curl', 3, 8, 12, 1, 90, 12, true),
    (4, 1, 'Overhead Triceps Extension', 3, 8, 12, 1.25, 90, 20, true),
    (4, 2, 'Hammer Curl', 3, 8, 12, 1, 90, 12, true),
    (4, 3, 'Triceps Pushdown', 3, 8, 12, 1.25, 90, 22.5, true),
    (4, 4, 'Cable Crunch', 3, 8, 12, 2.5, 90, 35, true),
    (5, 0, 'Overhead Press', 3, 8, 12, 1.25, 90, 40, false),
    (5, 1, 'Lat Pulldown', 3, 8, 12, 2.5, 90, 55, false),
    (5, 2, 'Incline Barbell Bench Press', 3, 8, 12, 2.5, 90, 55, false),
    (5, 3, 'Cable Fly', 3, 8, 12, 1.25, 90, 12.5, true),
    (5, 4, 'Lateral Raise', 3, 8, 12, 1, 90, 8, true),
    (5, 5, 'Rear Delt Fly', 3, 8, 12, 1, 90, 6, true),
    (6, 0, 'Hip Abduction Machine', 3, 8, 12, 2.5, 90, 50, true),
    (6, 1, 'Hack Squat', 3, 8, 12, 5, 90, 80, false),
    (6, 2, 'Seated Leg Curl', 3, 8, 12, 2.5, 90, 40, false),
    (6, 3, 'Leg Extension', 3, 8, 12, 2.5, 90, 40, false),
    (6, 4, 'Standing Calf Raise', 3, 8, 12, 2.5, 90, 60, true);

  update demo_plan set reps = array_fill(mn, array[sets]);
  update demo_plan dp set pe = x.id from (
    select dp2.ctid as c, gen_random_uuid() as id from demo_plan dp2
  ) x where dp.ctid = x.c;

  insert into public.planned_exercises (id, workout_day_id, user_id, exercise_id, sort_order, target_sets, min_reps, max_reps, progression_mode, increment_kg, rest_seconds)
  select dp.pe, v_days[dp.day], v_uid, e.id, dp.ord, dp.sets, dp.mn, dp.mx, 'double', dp.inc, dp.rest
  from demo_plan dp join public.exercises e on e.name = dp.name and e.user_id is null;

  -- A custom exercise, to show custom ones in the library.
  insert into public.exercises (user_id, name, muscle_groups, equipment, movement_type, is_custom, default_increment_kg, instructions)
  values (v_uid, 'Cable Y-Raise', '{"shoulders","upper back"}', 'cable', 'isolation', true, 1.25, 'Low pulley, thumbs up, raise to a Y.');

  for v_i in 0 .. v_n - 1 loop
    v_day := v_days[(v_i % 6) + 1];
    -- Roughly every 1.5 days, cycling the 6 days, ending yesterday.
    v_date := date_trunc('day', now()) - make_interval(days => ((v_n - v_i) * 3 / 2)) + make_interval(hours => 17 + (v_i % 3), mins => (v_i * 7) % 60);
    v_bad := (v_i % 13 = 9);  -- an occasional off day

    insert into public.workout_sessions (user_id, split_id, workout_day_id, name, started_at, completed_at, status, notes)
    values (v_uid, v_split, v_day, (array['PUSH','PULL','LEGS','A&A','UPPER','LOWER'])[(v_i % 6) + 1], v_date, v_date + interval '62 minutes', 'completed',
            case when v_bad then 'Slept badly, low energy.' else null end)
    returning id into v_sess;

    for r in select * from demo_plan where day = (v_i % 6) + 1 order by ord loop
      insert into public.session_exercises (session_id, user_id, exercise_id, sort_order, target_sets, min_reps, max_reps, progression_mode, increment_kg, rest_seconds, status, notes)
      select v_sess, v_uid, e.id, r.ord, r.sets, r.mn, r.mx, 'double', r.inc, r.rest, 'done',
             case when r.name = 'Incline Barbell Bench Press' and v_i % 12 = 0 then 'Paused first rep, felt strong.' else null end
      from public.exercises e where e.name = r.name and e.user_id is null
      returning id into v_se;

      v_set_no := 0;
      -- Warm-up sets for the big lifts (never count toward progression).
      if r.name in ('Incline Barbell Bench Press', 'Hack Squat') then
        v_set_no := v_set_no + 1;
        insert into public.sets (session_exercise_id, user_id, set_number, weight_kg, reps, set_type, is_completed, completed_at)
        values (v_se, v_uid, v_set_no, round(r.w * 0.5 / 2.5) * 2.5, 10, 'warmup', true, v_date + interval '5 minutes');
      end if;

      for v_s in 1 .. r.sets loop
        v_set_no := v_set_no + 1;
        insert into public.sets (session_exercise_id, user_id, set_number, weight_kg, reps, set_type, is_completed, completed_at)
        values (v_se, v_uid, v_set_no, r.w, greatest(1, r.reps[v_s] - case when v_bad then 2 else 0 end), 'working', true,
                v_date + make_interval(mins => 8 + v_set_no * 3));
      end loop;

      -- Progress for next time (skip after an off day).
      if not v_bad then
        v_thresh := r.mx + case when r.small and r.inc / r.w > 0.08 then 3 else 0 end;
        v_reps := r.reps;
        if (select min(x) from unnest(v_reps) x) >= v_thresh then
          update demo_plan set w = w + inc, reps = array_fill(greatest(mn, mx - 3 - case when small then 2 else 0 end), array[sets]) where pe = r.pe;
        else
          -- Add a rep to the weakest set (sometimes two), with a natural drop-off on the last set.
          for v_s in 1 .. (case when random() < 0.35 then 2 else 1 end) loop
            select i into v_weak from generate_subscripts(v_reps, 1) i order by v_reps[i], i limit 1;
            v_reps[v_weak] := least(v_thresh, v_reps[v_weak] + 1);
          end loop;
          update demo_plan set reps = v_reps where pe = r.pe;
        end if;
      end if;
    end loop;
  end loop;
end $$;
