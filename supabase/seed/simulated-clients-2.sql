-- 30 more simulated clients (martyn, 2026-12-27): 4 women and 26 men, on top of simulated-clients.sql,
-- which has to be run first and explains how they work, how to pause them and how to remove them.
-- Run once as postgres (SQL editor). It stops if one of the usernames already exists.

begin;
select pg_advisory_xact_lock(hashtext('sim.tick'));

-- Follow what the app does since "main split" and "strength / hypertrophy" were added: train from the
-- main split, take the workout planned for that weekday if there is one, and keep each exercise's focus.
do $$
declare
  f text := pg_get_functiondef('sim.start_workout(uuid, timestamptz)'::regprocedure);
  r record;
begin
  for r in select * from (values
    ('order by s.sort_order, s.created_at limit 1;', 'order by s.is_main desc, s.sort_order, s.created_at limit 1;'),
    (E'% array_length(v_days, 1) end + 1];\n', E'% array_length(v_days, 1) end + 1];\n  select coalesce((select d.id from public.workout_days d where d.id = any (v_days)\n    and extract(isodow from p_at at time zone ''Australia/Melbourne'')::smallint = any (d.weekdays) order by d.sort_order limit 1), v_day) into v_day;\n'),
    ('increment_kg, rest_seconds, created_at)', 'increment_kg, rest_seconds, focus, created_at)'),
    ('r.increment_kg, r.rest_seconds, p_at)', 'r.increment_kg, r.rest_seconds, r.focus, p_at)')
  ) v(old, new) loop
    if (length(f) - length(replace(f, r.old, ''))) <> length(r.old) then raise exception 'start_workout has changed: %', r.old; end if;
    f := replace(f, r.old, r.new);
  end loop;
  execute f;
end $$;

-- Workout days to build splits from: "exercise|sets|min-max; ...".
create temp table day_kinds (code text primary key, name text, plan text) on commit drop;
insert into day_kinds values
  ('p1', 'PUSH', 'Barbell Bench Press|4|6-10;Incline Dumbbell Press|3|8-12;Machine Shoulder Press|3|8-12;Lateral Raise|3|12-15;Triceps Pushdown|3|10-12'),
  ('p2', 'PUSH B', 'Overhead Press|4|5-8;Dumbbell Bench Press|3|8-12;Cable Fly|3|10-15;Cable Lateral Raise|3|12-15;Skull Crusher|3|8-12'),
  ('p3', 'PUSH', 'Barbell Bench Press|5|4-6;Seated Dumbbell Shoulder Press|3|6-10;Weighted Dip|3|6-10;Lateral Raise|3|10-15'),
  ('p4', 'CHEST & TRIS', 'Incline Barbell Bench Press|4|6-10;Machine Chest Press|3|8-12;Pec Deck|3|10-15;Overhead Triceps Extension|3|10-12;Triceps Pushdown|3|10-15'),
  ('p5', 'PUSH', 'Machine Chest Press|3|8-12;Seated Dumbbell Shoulder Press|3|8-12;Cable Fly|3|12-15;Triceps Pushdown|3|10-15'),
  ('l1', 'PULL', 'Barbell Row|4|6-10;Lat Pulldown|3|8-12;Face Pull|3|12-15;Barbell Curl|3|8-12;Hammer Curl|2|10-12'),
  ('l2', 'PULL B', 'Pull-up (Bodyweight)|3|6-12;Chest-Supported Row|3|8-12;Straight-Arm Pulldown|3|10-15;Rear Delt Fly|3|12-15;Preacher Curl|3|8-12'),
  ('l3', 'PULL', 'Deadlift|3|3-6;Weighted Pull-up|3|5-8;Seated Cable Row|3|8-12;Shrug|3|8-12;Dumbbell Curl|3|8-12'),
  ('l4', 'BACK & BIS', 'Lat Pulldown|4|8-12;Dumbbell Row|3|8-12;Seated Cable Row|3|10-12;Cable Curl|3|10-12;Hammer Curl|3|10-12'),
  ('l5', 'PULL', 'Lat Pulldown|3|8-12;Seated Cable Row|3|8-12;Dumbbell Curl|3|8-12'),
  ('g1', 'LEGS', 'Back Squat|4|5-8;Romanian Deadlift|3|8-12;Leg Extension|3|10-15;Seated Leg Curl|3|10-12;Standing Calf Raise|4|10-15'),
  ('g2', 'LEGS B', 'Leg Press|4|8-12;Bulgarian Split Squat|3|8-12;Lying Leg Curl|3|10-12;Seated Calf Raise|4|12-15'),
  ('g3', 'LEGS', 'Hack Squat|4|6-10;Leg Press|3|10-12;Leg Extension|3|12-15;Seated Leg Curl|3|10-12'),
  ('g4', 'LEGS', 'Leg Press|3|10-12;Leg Extension|3|10-15;Lying Leg Curl|3|10-15;Cable Crunch|3|10-15'),
  ('g5', 'LEGS & ABS', 'Front Squat|4|6-10;Walking Lunge|3|10-12;Seated Leg Curl|3|10-12;Hanging Leg Raise|3|8-15'),
  ('a1', 'ARMS', 'Preacher Curl|4|8-12;Skull Crusher|4|8-12;Hammer Curl|3|10-12;Triceps Pushdown|3|10-12;Lateral Raise|3|12-15'),
  ('a2', 'SHOULDERS & ARMS', 'Seated Dumbbell Shoulder Press|4|8-10;Lateral Raise|4|12-15;Rear Delt Fly|3|12-15;Barbell Curl|3|8-12;Close-Grip Bench Press|3|6-10'),
  ('u1', 'UPPER', 'Incline Dumbbell Press|3|8-10;Chest-Supported Row|3|8-12;Machine Shoulder Press|3|8-12;Lat Pulldown|3|8-12;Cable Curl|3|10-12;Triceps Pushdown|3|10-12'),
  ('w1', 'LOWER', 'Romanian Deadlift|4|6-10;Hack Squat|3|8-12;Leg Extension|3|12-15;Standing Calf Raise|3|10-15;Cable Crunch|3|10-15'),
  ('f1', 'FULL BODY', 'Goblet Squat|3|10-12;Dumbbell Bench Press|3|8-12;Dumbbell Row|3|8-12;Lateral Raise|3|12-15;Rowing Machine|1|1-1'),
  ('c1', 'CONDITIONING', 'Goblet Squat|3|12-15;Push-up (Bodyweight)|3|10-20;Hanging Leg Raise|3|8-15;Incline Walk|1|1-1'),
  ('b1', 'GLUTES', 'Hip Thrust|4|6-10;Romanian Deadlift|3|8-12;Bulgarian Split Squat|3|8-12;Cable Glute Kickback|3|12-15;Hip Abduction Machine|3|15-20'),
  ('b2', 'LEGS & GLUTES', 'Leg Press|3|10-12;Hip Thrust|3|10-12;Walking Lunge|3|10-12;Seated Leg Curl|3|10-12;Hip Abduction Machine|3|15-20'),
  ('b3', 'GLUTE PUMP', 'Glute Kickback Machine|4|12-15;Goblet Squat|3|12-15;Lying Leg Curl|3|12-15;Hip Abduction Machine|4|15-20;Stairmaster|1|1-1'),
  ('b4', 'PUSH', 'Seated Dumbbell Shoulder Press|3|8-12;Lateral Raise|3|12-15;Machine Chest Press|3|10-12;Triceps Pushdown|3|10-12;Incline Walk|1|1-1'),
  ('b5', 'PULL', 'Lat Pulldown|3|8-12;Seated Cable Row|3|10-12;Rear Delt Fly|3|12-15;Cable Curl|3|10-12');

-- Exercises people pick between, so two people on the same kind of day don't have the same workout.
create temp table choices (options text[]) on commit drop;
insert into choices values
  ('{Barbell Bench Press,Dumbbell Bench Press,Machine Chest Press}'), ('{Incline Barbell Bench Press,Incline Dumbbell Press}'),
  ('{Cable Fly,Pec Deck}'), ('{Seated Dumbbell Shoulder Press,Machine Shoulder Press}'), ('{Lateral Raise,Cable Lateral Raise}'),
  ('{Triceps Pushdown,Overhead Triceps Extension}'), ('{Barbell Row,Dumbbell Row,Chest-Supported Row,Seated Cable Row}'),
  ('{Rear Delt Fly,Cable Rear Delt Fly,Face Pull}'), ('{Dumbbell Curl,Cable Curl,Preacher Curl,Barbell Curl}'),
  ('{Leg Press,Hack Squat}'), ('{Lying Leg Curl,Seated Leg Curl}'), ('{Standing Calf Raise,Seated Calf Raise}'),
  ('{Bulgarian Split Squat,Walking Lunge}'), ('{Cable Glute Kickback,Glute Kickback Machine}'), ('{Incline Walk,Stairmaster}');

-- The people. Columns as in sim.people; days are ISO weekdays, "kinds" are the days of their split.
create temp table newcomers (username text, gender text, up numeric, lo numeric, days int[], t time, we time, miss numeric, pace numeric,
  wu boolean, bw numeric, drift numeric, steps int, first_day int, split text, kinds text[]) on commit drop;
insert into newcomers values
  ('emma', 'female', 0.40, 0.76, '{1,3,4,6}', '06:40', '09:30', 0.14, 2.1, true, 59.4, -0.1, 11000, 0, 'Glute Focus PPL', '{b1,b5,b2,b4}'),
  ('sophie', 'female', 0.34, 0.60, '{2,4,6}', '18:10', '10:40', 0.20, 2.0, false, 64.1, -0.4, 8200, 1, 'Booty Basics', '{b2,b4,b3}'),
  ('olivia', 'female', 0.46, 0.92, '{1,2,3,5,6}', '05:55', '08:10', 0.08, 2.4, true, 67.3, 0.1, null, 2, 'Glutes x3', '{b1,b5,b3,b4,b2}'),
  ('georgia', 'female', 0.38, 0.70, '{1,2,4,7}', '12:20', '11:00', 0.17, 2.0, false, null, 0, 9600, 3, 'Peach Plan', '{b2,b5,b1,b4}'),
  ('noah', 'male', 0.93, 0.88, '{1,2,4,5}', '17:30', '10:00', 0.14, 2.3, true, 77.4, 0.2, null, 0, 'PPL + Upper', '{p1,l1,g1,u1}'),
  ('jack', 'male', 1.10, 1.05, '{1,2,3,5,6}', '06:05', '08:30', 0.10, 2.6, true, 84.9, 0.2, null, 2, 'Push Pull Legs', '{p2,l3,g1,p1,l2}'),
  ('oliver', 'male', 0.72, 0.70, '{1,3,5}', '19:20', '14:00', 0.22, 2.0, false, 71.8, 0.3, 7400, 0, 'PPL', '{p5,l5,g4}'),
  ('sam', 'male', 0.86, 0.95, '{2,3,5,7}', '07:20', '09:10', 0.15, 2.2, true, 80.2, -0.3, 10400, 1, 'PPL + Full Body', '{p1,l4,g5,f1}'),
  ('alex', 'male', 1.00, 0.84, '{1,2,4,5,6}', '16:10', '12:30', 0.13, 2.1, true, 78.8, 0.1, null, 3, 'PPL + Arms', '{p4,l1,g2,a1}'),
  ('dylan', 'male', 1.24, 1.18, '{1,2,4,5}', '05:40', '07:45', 0.08, 2.9, true, 91.5, 0.2, null, 1, 'Power PPL', '{p3,l3,g1,a2}'),
  ('connor', 'male', 0.80, 0.74, '{1,3,4,6}', '20:10', '15:30', 0.20, 2.1, false, null, 0, null, 0, 'Bro PPL', '{p4,l4,a2,g4}'),
  ('jordan', 'male', 1.06, 0.90, '{2,3,5,6,7}', '13:10', '11:40', 0.14, 2.2, true, 82.0, 0.1, 8900, 2, 'PPL Upper Lower', '{p1,l2,g3,u1,w1}'),
  ('aaron', 'male', 0.90, 0.98, '{1,3,5,6}', '09:15', '10:20', 0.12, 2.4, true, 85.7, -0.5, 12300, 1, 'PPL + Cardio', '{p5,l4,g2,c1}'),
  ('kyle', 'male', 1.34, 1.22, '{1,2,3,5,6}', '18:20', '09:50', 0.08, 2.8, true, 97.2, 0.2, null, 4, 'Mass PPL', '{p3,l1,g3,p4,l3}'),
  ('blake', 'male', 0.97, 1.02, '{1,2,4,6}', '17:05', '13:20', 0.15, 2.3, true, 83.3, 0, null, 2, 'PPL + Lower', '{p2,l1,g1,w1}'),
  ('cooper', 'male', 0.66, 0.62, '{2,4,6}', '16:00', '14:45', 0.22, 1.9, false, 66.9, 0.4, null, 0, 'Starter PPL', '{p5,l5,g4}'),
  ('mitch', 'male', 1.15, 1.20, '{1,2,3,4,6}', '05:50', '08:20', 0.09, 2.6, true, 92.8, -0.2, null, 0, 'PPL x2', '{p1,l3,g1,p2,l2,g2}'),
  ('zac', 'male', 0.89, 0.76, '{1,2,4,5}', '19:40', '16:20', 0.18, 2.0, false, 73.5, 0.2, null, 3, 'Chest Day First', '{p4,l4,g3,a1}'),
  ('lucas', 'male', 1.02, 0.96, '{1,3,4,5,7}', '11:15', '12:10', 0.12, 2.2, true, 79.1, 0, 9900, 1, 'PPL Pump', '{p1,l4,g2,a2,l2}'),
  ('harry', 'male', 0.78, 0.86, '{2,4,7}', '08:05', '10:50', 0.20, 2.1, false, 88.6, -0.6, 7800, 0, 'PPL', '{p5,l1,g4}'),
  ('max', 'male', 1.20, 1.08, '{1,2,3,5,6}', '14:30', '11:20', 0.10, 2.5, true, 87.9, 0.1, null, 2, 'PPL Hypertrophy', '{p1,l2,g3,p4,l1}'),
  ('cody', 'male', 0.95, 0.80, '{1,2,4,6}', '20:40', '17:10', 0.17, 2.1, true, null, 0, null, 1, 'Night Shift PPL', '{p2,l4,g5,a1}'),
  ('jayden', 'male', 0.84, 0.72, '{1,3,5,6}', '15:45', '13:40', 0.19, 1.9, false, 70.4, 0.4, null, 0, 'Lean Bulk PPL', '{p4,l5,g3,u1}'),
  ('matt', 'male', 1.08, 1.14, '{2,3,4,6}', '06:25', '08:55', 0.11, 2.7, true, 89.3, -0.2, 10100, 3, 'PPL + Full Body', '{p3,l1,g1,f1}'),
  ('chris', 'male', 0.99, 0.93, '{1,2,4,5}', '12:45', '10:10', 0.14, 2.2, true, 81.6, 0, 8600, 0, 'Lunch Break PPL', '{p1,l4,g4,u1}'),
  ('anthony', 'male', 1.28, 1.02, '{1,2,3,5,7}', '21:00', '18:00', 0.12, 2.4, true, 90.1, 0.1, null, 2, 'Upper Heavy PPL', '{p3,l2,g2,p4,a2}'),
  ('dom', 'male', 1.40, 1.30, '{1,2,4,5,6}', '10:40', '09:20', 0.07, 2.9, true, 104.6, 0.1, null, 1, 'Strongman PPL', '{p3,l3,g1,a2,w1}'),
  ('kane', 'male', 0.92, 0.90, '{2,3,5,6}', '18:50', '14:20', 0.16, 2.2, true, 76.0, 0.2, null, 2, 'PPL Upper', '{p2,l1,g2,u1}'),
  ('brodie', 'male', 0.75, 0.82, '{1,4,6}', '17:50', '12:50', 0.21, 2.1, false, 94.7, -0.7, 9200, 1, 'Fat Loss PPL', '{p5,l4,g4,c1}'),
  ('toby', 'male', 0.87, 0.78, '{1,2,3,5}', '08:40', '11:10', 0.15, 2.0, true, 74.3, 0.1, null, 0, 'PPL + Shoulders', '{p1,l5,g5,a2}');

do $$
declare
  v_trainer uuid;
  v_uid uuid;
  v_split uuid;
  v_day uuid;
  p record;
  k record;
  x record;
  r record;
  v_dayno int;
  v_name text;
  v_used text[];
  v_joined timestamptz;
  v_before int := (select count(*) from sim.people);
  v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  select u.id into v_trainer from auth.users u join public.profiles pr on pr.id = u.id
  where u.email = 'martyn@users.workout-tracker.invalid' and pr.is_trainer;
  if v_trainer is null then raise exception 'Trainer account "martyn" not found.'; end if;

  for p in select * from newcomers loop
    perform public.sign_up_with_username(p.username, encode(extensions.gen_random_bytes(24), 'hex'));
    select id into strict v_uid from auth.users where email = p.username || '@users.workout-tracker.invalid';
    insert into sim.people (user_id, username, upper, lower, train_days, weekday_time, weekend_time, miss, rest_min, warmups, bodyweight, drift, steps, first_day, since)
    values (v_uid, p.username, p.up, p.lo, p.days, p.t, p.we, p.miss, p.pace, p.wu, p.bw, p.drift, p.steps, p.first_day, v_today - 7);
    update public.profiles set gender = p.gender where id = v_uid;
    insert into public.trainer_clients (trainer_id, client_id) values (v_trainer, v_uid);
    insert into public.friendships (requester, addressee, status, responded_at) values (v_uid, v_trainer, 'accepted', now());
    insert into public.training_splits (user_id, name) values (v_uid, p.split) returning id into v_split;

    v_dayno := 0;
    for k in select d.name, d.plan from unnest(p.kinds) with ordinality c(code, n) join day_kinds d using (code) order by c.n loop
      insert into public.workout_days (split_id, user_id, name, sort_order) values (v_split, v_uid, k.name, v_dayno) returning id into v_day;
      v_dayno := v_dayno + 1;
      v_used := '{}';
      for x in
        select split_part(e, '|', 1) as name, split_part(e, '|', 2)::int as sets,
          split_part(split_part(e, '|', 3), '-', 1)::int as mn, split_part(split_part(e, '|', 3), '-', 2)::int as mx, n
        from unnest(string_to_array(k.plan, ';')) with ordinality t(e, n) order by n
      loop
        v_name := x.name;
        -- Heavy lifts stay; the rest is sometimes swapped for something similar that isn't in the day yet.
        if (x.mn >= 8 or x.mn = 1) and random() < 0.4 then
          select coalesce((select o from choices c, unnest(c.options) o where x.name = any (c.options)
            and o <> all (v_used) and position(o || '|' in k.plan) = 0 order by random() limit 1), x.name) into v_name;
        end if;
        v_used := v_used || v_name;
        insert into public.planned_exercises (workout_day_id, user_id, exercise_id, sort_order, target_sets, min_reps, max_reps, increment_kg, rest_seconds)
        select v_day, v_uid, e.id, x.n - 1, x.sets, x.mn, x.mx, coalesce(e.default_increment_kg, 2.5), case when e.movement_type = 'compound' then 150 else 90 end
        from public.exercises e where e.user_id is null and e.archived_at is null and e.name = v_name;
        if not found then raise exception 'No library exercise called "%".', v_name; end if;
      end loop;
    end loop;
  end loop;
  if (select count(*) from sim.people) <> v_before + 30 then raise exception 'Expected 30 new people.'; end if;

  -- The past 7 days, then today up to now. Anyone who would have trained less than twice gets a new week.
  for attempt in 1 .. 50 loop
    for i in reverse 7 .. 1 loop
      perform sim.plan_day(v_today - i);
    end loop;
    delete from sim.agenda where user_id in (
      select a.user_id from sim.agenda a join sim.people s using (user_id) join newcomers n on n.username = s.username
      group by a.user_id having count(a.start_at) < 2);
    exit when not found;
  end loop;
  perform sim.tick();
  if exists (select 1 from sim.agenda a join sim.people s using (user_id) join newcomers n on n.username = s.username
             where a.started and not exists (select 1 from sim.sessions ss join public.workout_sessions ws on ws.id = ss.session_id
               where ss.user_id = a.user_id and (ws.started_at at time zone 'Australia/Melbourne')::date = a.day)) then
    raise exception 'Some past workouts could not be created.';
  end if;

  -- Join dates spread over the weeks before each person's first workout, and "Active ... ago" for each.
  for r in
    select s.user_id, f.first_at, f.last_at, floor(power(random(), 1.3) * 20)::int as gap
    from newcomers n join sim.people s on s.username = n.username
    cross join lateral (select min(ws.started_at) as first_at, max(coalesce(ws.completed_at, now())) as last_at
                        from public.workout_sessions ws where ws.user_id = s.user_id) f
  loop
    v_joined := case when r.gap = 0 then coalesce(r.first_at, now()) - make_interval(secs => 900 + random() * 2400)
      else ((coalesce(r.first_at, now()) at time zone 'Australia/Melbourne')::date - r.gap + time '08:00') at time zone 'Australia/Melbourne' + make_interval(secs => random() * 50400) end;
    update auth.users set created_at = v_joined, email_confirmed_at = v_joined where id = r.user_id;
    update auth.identities set created_at = v_joined where user_id = r.user_id;
    update public.profiles set created_at = v_joined,
      last_seen_at = greatest(coalesce(r.last_at, '-infinity'), now() - make_interval(mins => 4 + (random() * 600)::int)) where id = r.user_id;
  end loop;
end $$;

commit;
