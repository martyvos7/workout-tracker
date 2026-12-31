-- 50 more simulated clients (martyn, 2026-12-31), after simulated-clients.sql and simulated-clients-2.sql.
-- First names repeat with small variations, 14 of the men are a lot stronger, and join dates keep the
-- sign-ups chart growing up to 1 January 2027. Nobody has history from before they joined.
-- The dates are fixed, so this is a record of what ran, not something to run again later.
begin;
select pg_advisory_xact_lock(hashtext('sim.tick'));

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

-- The people. Columns as in sim.people plus the join date; "kinds" are the days of their split.
create temp table newcomers (username text, gender text, joined date, up numeric, lo numeric, days int[], t time, we time, miss numeric, pace numeric,
  wu boolean, bw numeric, drift numeric, steps int, first_day int, split text, kinds text[]) on commit drop;
insert into newcomers values
  ('emma1', 'female', '2026-12-19', 0.45, 0.90, '{1,3,4,5,7}', '12:15', '15:00', 0.11, 2.1, true, 66.9, 0.1, null, 2, 'Booty Builder', '{b1,b4,b3,b5,b2}'),
  ('emmaa', 'female', '2026-12-29', 0.49, 0.94, '{1,3,5,6}', '14:20', '09:00', 0.07, 2.4, true, 68.4, 0.4, 12400, 3, 'Glute Focus PPL', '{b1,b5,b2,b4}'),
  ('soph', 'female', '2026-12-24', 0.37, 0.71, '{1,2,3,5,6}', '06:10', '16:40', 0.10, 2.4, false, null, 0.4, null, 1, 'Booty Builder', '{b1,b4,b3,b5,b2}'),
  ('liv', 'female', '2026-12-29', 0.38, 0.85, '{1,2,3,5,6}', '16:15', '15:40', 0.18, 2.2, false, 55.9, 0.1, null, 3, 'Booty Builder', '{b1,b4,b3,b5,b2}'),
  ('georgie', 'female', '2026-12-26', 0.62, 1.35, '{2,4,5,7}', '05:45', '09:20', 0.11, 2.0, true, null, -0.3, null, 0, 'Glutes & Upper', '{b2,b5,b3,b4}'),
  ('jessie', 'female', '2026-12-29', 0.49, 0.91, '{2,3,5,6,7}', '18:40', '16:40', 0.10, 2.0, false, 65.3, -0.2, 10000, 3, 'Booty Builder', '{b1,b4,b3,b5,b2}'),
  ('jess2', 'female', '2026-12-14', 0.38, 0.73, '{1,2,3,5,6}', '09:30', '08:40', 0.17, 2.0, true, 57.9, 0.3, 8900, 1, 'Glutes & Upper', '{b2,b5,b3,b4}'),
  ('chlo', 'female', '2026-12-20', 0.40, 0.85, '{1,2,4,5,6}', '20:20', '12:20', 0.13, 2.3, true, null, -0.4, null, 3, 'Booty Builder', '{b1,b4,b3,b5,b2}'),
  ('jake1', 'male', '2026-12-29', 0.88, 0.72, '{2,4,5,7}', '11:10', '09:00', 0.16, 2.4, true, 75.0, 0.1, null, 1, 'PPL + Upper', '{p1,l4,g1,u1}'),
  ('jakey', 'male', '2026-12-27', 0.90, 0.64, '{2,3,5,7}', '16:50', '12:20', 0.19, 2.0, true, null, 0.3, null, 1, 'PPL + Arms', '{p4,l2,g3,a1}'),
  ('jack7', 'male', '2026-12-29', 0.79, 0.69, '{1,2,4,6}', '05:45', '13:40', 0.19, 2.3, true, 88.1, 0.3, null, 2, 'Lean PPL', '{p2,l5,g3,c1}'),
  ('jackk', 'male', '2026-12-30', 1.79, 1.59, '{2,3,5,6,7}', '12:15', '11:00', 0.16, 2.7, true, 109.7, 0.4, 6800, 4, 'Heavy PPL', '{p3,l1,g1,p2,l3}'),
  ('jacko', 'male', '2026-12-27', 0.69, 0.75, '{1,2,4,6}', '17:20', '11:40', 0.14, 1.9, true, 69.7, -0.0, null, 2, 'PPL + Full Body', '{p5,l5,g4,f1}'),
  ('josh2', 'male', '2026-12-30', 0.94, 0.89, '{2,3,5,7}', '09:30', '09:20', 0.08, 2.2, false, 87.5, -0.1, null, 1, 'PPL', '{p1,l1,g1}'),
  ('joshy', 'male', '2026-12-26', 0.77, 0.73, '{1,3,5,6}', '17:20', '15:20', 0.18, 2.3, false, 88.6, 0.2, 12100, 1, 'PPL', '{p1,l1,g1}'),
  ('joshh', 'male', '2026-12-26', 1.68, 1.64, '{1,2,4,6}', '11:10', '10:40', 0.13, 2.7, true, null, -0.1, 8400, 3, 'Power PPL', '{p3,l3,g1,a2}'),
  ('benny', 'male', '2026-12-28', 1.11, 1.10, '{1,2,4,5}', '12:15', '12:00', 0.17, 2.0, false, 87.3, -0.2, null, 3, 'PPL + Lower', '{p1,l2,g3,w1}'),
  ('ben10', 'male', '2026-12-31', 1.68, 1.48, '{1,2,4,6}', '16:15', '10:40', 0.13, 2.6, true, 108.0, 0.1, null, 2, 'Power PPL', '{p3,l3,g1,a2}'),
  ('mikey', 'male', '2026-12-23', 1.16, 0.78, '{1,4,6}', '12:15', '16:40', 0.15, 2.0, true, 69.1, -0.2, 10400, 1, 'PPL', '{p1,l1,g1}'),
  ('mike', 'male', '2026-12-31', 1.73, 1.64, '{1,2,4,5,6}', '08:20', '15:40', 0.13, 2.9, true, 93.5, -0.3, 7400, 1, 'Strength PPL', '{p3,l3,g1,u1}'),
  ('luke1', 'male', '2026-12-28', 1.06, 0.95, '{1,3,5,6}', '18:15', '13:40', 0.16, 2.2, true, null, -0.2, null, 0, 'Chest & Back First', '{p4,l4,g5,u1}'),
  ('lukey', 'male', '2026-12-28', 1.09, 0.95, '{1,2,3,5,6}', '20:20', '12:00', 0.08, 2.4, false, 86.4, -0.1, 12200, 1, 'PPL x2', '{p1,l1,g1,p2,l2,g2}'),
  ('tyler2', 'male', '2027-01-01', 0.79, 0.82, '{1,3,5,6}', '06:30', '09:20', 0.14, 2.0, true, null, -0.3, null, 1, 'Chest & Back First', '{p4,l4,g5,u1}'),
  ('tylerr', 'male', '2026-12-23', 1.67, 1.55, '{1,2,4,6}', '16:15', '16:20', 0.16, 2.9, true, null, -0.3, null, 2, 'Power PPL', '{p3,l3,g1,a2}'),
  ('liam1', 'male', '2026-12-24', 1.08, 0.98, '{1,3,5,6}', '07:15', '12:40', 0.13, 2.1, true, 80.8, -0.0, 10900, 2, 'PPL + Upper', '{p1,l4,g1,u1}'),
  ('liamm', 'male', '2026-12-28', 1.83, 1.55, '{2,3,5,6,7}', '15:30', '14:00', 0.12, 2.8, true, 111.1, 0.2, null, 0, 'Strength PPL', '{p3,l3,g1,u1}'),
  ('ethan3', 'male', '2027-01-01', 0.93, 0.80, '{2,4,5,7}', '17:45', '15:40', 0.17, 1.9, true, 77.0, 0.2, 10900, 3, 'PPL + Lower', '{p1,l2,g3,w1}'),
  ('ryan1', 'male', '2026-12-30', 1.83, 1.55, '{2,3,5,6,7}', '12:15', '14:00', 0.19, 2.6, true, 93.7, 0.1, 9300, 4, 'Big Lifts PPL', '{p3,l3,g5,p4,l1}'),
  ('ryann', 'male', '2026-12-30', 0.97, 0.81, '{1,2,4,6}', '16:50', '14:00', 0.16, 2.0, true, 84.1, 0.0, null, 3, 'PPL + Shoulders', '{p5,l1,g2,a2}'),
  ('nate', 'male', '2026-12-27', 1.11, 1.16, '{1,2,4,5}', '16:15', '12:00', 0.09, 2.2, true, null, -0.2, null, 0, 'PPL + Arms', '{p4,l2,g3,a1}'),
  ('nathan2', 'male', '2026-12-20', 1.64, 1.60, '{2,4,5,7}', '06:10', '08:00', 0.10, 2.7, true, 106.2, -0.0, 8900, 0, 'Strength PPL', '{p3,l3,g1,u1}'),
  ('marc', 'male', '2026-12-29', 0.70, 0.64, '{1,2,4,5}', '07:15', '13:40', 0.18, 2.4, false, null, 0.3, null, 3, 'PPL + Arms', '{p4,l2,g3,a1}'),
  ('marcus1', 'male', '2026-12-29', 1.62, 1.61, '{1,2,4,5,6}', '19:45', '13:40', 0.15, 2.6, true, null, -0.0, null, 1, 'Heavy PPL', '{p3,l1,g1,p2,l3}'),
  ('noah1', 'male', '2026-12-30', 1.72, 1.66, '{1,3,4,5,7}', '12:50', '15:20', 0.16, 2.8, true, 102.8, -0.1, null, 2, 'Power PPL', '{p3,l3,g1,a2}'),
  ('noahh', 'male', '2026-12-30', 0.71, 0.94, '{1,3,5,6}', '07:15', '15:00', 0.16, 2.4, false, 66.0, 0.2, null, 2, 'PPL + Arms', '{p4,l2,g3,a1}'),
  ('ollie', 'male', '2026-12-19', 0.66, 1.13, '{1,3,5,6}', '16:15', '11:20', 0.08, 2.3, true, null, -0.1, 9800, 2, 'PPL + Shoulders', '{p5,l1,g2,a2}'),
  ('oliver2', 'male', '2026-12-31', 0.98, 1.16, '{1,3,4,5,7}', '18:40', '12:20', 0.15, 2.1, true, 78.1, 0.0, null, 0, 'PPL + Upper', '{p1,l4,g1,u1}'),
  ('sammy', 'male', '2026-12-31', 1.03, 1.09, '{2,3,5,7}', '18:40', '12:20', 0.12, 1.9, false, null, -0.4, null, 0, 'PPL + Lower', '{p1,l2,g3,w1}'),
  ('sam1', 'male', '2026-12-31', 1.24, 0.96, '{1,3,5,6}', '20:20', '13:40', 0.08, 2.4, false, 76.6, -0.2, null, 0, 'PPL + Shoulders', '{p5,l1,g2,a2}'),
  ('alex1', 'male', '2026-12-25', 1.19, 0.83, '{1,2,3,5,6}', '19:10', '10:40', 0.14, 2.0, false, 79.4, -0.1, null, 0, 'Chest & Back First', '{p4,l4,g5,u1}'),
  ('alexx', 'male', '2026-12-30', 1.70, 1.54, '{1,2,4,5,6}', '07:15', '13:20', 0.15, 2.7, true, null, -0.2, 10100, 2, 'Heavy PPL', '{p3,l1,g1,p2,l3}'),
  ('dylan2', 'male', '2026-12-31', 1.74, 1.68, '{1,3,4,5,7}', '09:30', '16:40', 0.10, 2.6, true, 109.1, 0.3, 10200, 3, 'Big Lifts PPL', '{p3,l3,g5,p4,l1}'),
  ('connor1', 'male', '2026-12-22', 0.96, 1.15, '{2,3,5,6,7}', '15:30', '08:00', 0.07, 2.1, true, 72.6, 0.3, null, 2, 'PPL + Arms', '{p4,l2,g3,a1}'),
  ('conor', 'male', '2026-12-17', 0.82, 0.68, '{2,4,6}', '12:15', '12:40', 0.11, 2.5, false, 90.8, -0.0, null, 0, 'Push Pull Legs', '{p2,l4,g2}'),
  ('kyle1', 'male', '2026-12-31', 1.66, 1.73, '{1,3,4,5,7}', '19:45', '12:40', 0.14, 2.8, true, 98.9, -0.2, 11800, 0, 'Heavy PPL', '{p3,l1,g1,p2,l3}'),
  ('coops', 'male', '2026-12-23', 0.82, 0.74, '{1,3,5,6}', '17:45', '08:00', 0.07, 2.1, false, 71.3, 0.3, null, 0, 'PPL + Lower', '{p1,l2,g3,w1}'),
  ('maxx', 'male', '2026-12-28', 1.75, 1.76, '{1,2,4,5,6}', '19:45', '15:20', 0.17, 2.8, true, 101.4, 0.2, null, 2, 'Big Lifts PPL', '{p3,l3,g5,p4,l1}'),
  ('matty', 'male', '2026-12-21', 1.01, 0.68, '{1,2,3,5,6}', '19:10', '14:20', 0.12, 2.2, true, 82.2, -0.0, null, 0, 'PPL + Arms', '{p4,l2,g3,a1}'),
  ('chris2', 'male', '2026-12-29', 1.21, 0.81, '{2,4,5,7}', '16:15', '14:00', 0.15, 1.9, false, 85.2, 0.2, null, 0, 'PPL + Lower', '{p1,l2,g3,w1}'),
  ('tobes', 'male', '2026-12-09', 1.19, 1.18, '{1,2,4,5,6}', '17:45', '11:20', 0.19, 2.4, true, null, -0.1, null, 4, 'PPL x2', '{p1,l1,g1,p2,l2,g2}');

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
    -- Out of the "too many new accounts" window; the real join date follows below.
    update auth.users set created_at = p.joined where id = v_uid;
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
  if (select count(*) from sim.people) <> v_before + 50 then raise exception 'Expected 50 new people.'; end if;

  -- The past 7 days and today, for each person from the day they joined.
  for i in reverse 7 .. 0 loop
    update sim.people s set active = n.joined <= v_today - i from newcomers n where n.username = s.username;
    perform sim.plan_day(v_today - i);
  end loop;
  perform sim.tick();
  if exists (select 1 from sim.agenda a join sim.people s using (user_id) join newcomers n on n.username = s.username
             where a.started and not exists (select 1 from sim.sessions ss join public.workout_sessions ws on ws.id = ss.session_id
               where ss.user_id = a.user_id and (ws.started_at at time zone 'Australia/Melbourne')::date = a.day)) then
    raise exception 'Some past workouts could not be created.';
  end if;

  -- Joined shortly before the first workout if that was the same day, else at some point in the day. "Active ... ago" for each.
  for r in
    select s.user_id, n.joined, f.first_at, f.last_at
    from newcomers n join sim.people s on s.username = n.username
    cross join lateral (select min(ws.started_at) as first_at, max(coalesce(ws.completed_at, now())) as last_at
                        from public.workout_sessions ws where ws.user_id = s.user_id) f
  loop
    v_joined := case when (r.first_at at time zone 'Australia/Melbourne')::date = r.joined then r.first_at - make_interval(secs => 600 + random() * 2400)
      else least((r.joined + time '08:00') at time zone 'Australia/Melbourne' + make_interval(secs => random() * 48600), now() - make_interval(secs => 300 + random() * 3600)) end;
    if r.first_at <= v_joined or (v_joined at time zone 'Australia/Melbourne')::date <> r.joined then raise exception 'Bad join date.'; end if;
    update auth.users set created_at = v_joined, email_confirmed_at = v_joined where id = r.user_id;
    update auth.identities set created_at = v_joined where user_id = r.user_id;
    update public.profiles set created_at = v_joined,
      last_seen_at = greatest(v_joined, r.last_at, now() - make_interval(mins => 4 + (random() * 600)::int)) where id = r.user_id;
  end loop;
end $$;

commit;
