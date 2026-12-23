-- Simulated clients (martyn, 2026-12-23): 15 made-up accounts (2 women, 13 men) that are clients and
-- friends of martyn and train by themselves: own split, own strength, own hours, some missed days.
--
-- Not a migration on purpose: it is sample data plus the little engine that keeps it moving.
-- Run once as postgres (SQL editor). It stops if the accounts already exist.
--
-- Everything lives in the private schema "sim", which the API doesn't expose. sim.people is the
-- list of which accounts are simulated; the engine only ever writes to accounts on that list.
--   Pause:      update sim.people set active = false;
--   Remove all: select sim.remove_all();
--
-- While martyn has the app open between 6 am and midnight (Melbourne), at least two of them are
-- training (sim.ensure_live), as far as one workout a day each allows. The rest of the time they only train when they normally would.
--
-- The engine reads each account's real plan when a workout starts, so if martyn edits a simulated
-- client's plan in the app, their next workout follows it.

begin;

create schema sim;
revoke all on schema sim from public;

create table sim.people (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  upper numeric not null,            -- strength against sim.standards, upper and lower body
  lower numeric not null,
  train_days int[] not null,         -- ISO weekdays, 1 = Monday
  weekday_time time not null,
  weekend_time time not null,
  miss numeric not null,             -- chance of skipping a training day
  rest_min numeric not null,         -- pace between sets, 2.4 = average
  warmups boolean not null,
  bodyweight numeric,                -- null = never logs body weight
  drift numeric not null default 0,  -- kg per week (bulking or cutting)
  steps int,                         -- null = never logs steps
  first_day int not null default 0,  -- where in the split their history starts
  since date not null default (now() at time zone 'Australia/Melbourne')::date,
  active boolean not null default true
);

-- One row per person per day: when they train (null = rest or missed) and what they log.
create table sim.agenda (
  user_id uuid not null references sim.people (user_id) on delete cascade,
  day date not null,
  start_at timestamptz,
  missed boolean not null default false,
  started boolean not null default false,
  weigh_at timestamptz,
  weight_kg numeric,
  steps_at timestamptz,
  steps int,
  primary key (user_id, day)
);

create table sim.lifts (
  user_id uuid not null references sim.people (user_id) on delete cascade,
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  weight numeric not null,
  reps int not null,
  primary key (user_id, exercise_id)
);

create table sim.sessions (
  session_id uuid primary key references public.workout_sessions (id) on delete cascade,
  user_id uuid not null references sim.people (user_id) on delete cascade,
  finish_at timestamptz not null
);

-- Sets that are still to come in a running workout. Each one is logged when it falls due.
create table sim.script (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.workout_sessions (id) on delete cascade,
  session_exercise_id uuid not null references public.session_exercises (id) on delete cascade,
  user_id uuid not null references sim.people (user_id) on delete cascade,
  due_at timestamptz not null,
  set_number int not null,
  set_type text not null default 'working',
  weight_kg numeric not null default 0,
  reps int not null default 0,
  duration_sec int, distance_km numeric, speed_kmh numeric, incline_pct numeric, level numeric
);
create index on sim.script (due_at);
create index on sim.script (session_id);
create index on sim.script (session_exercise_id);

-- Working weight for 8-12 reps for a man of strength 1.0 (reps for bodyweight lifts).
create table sim.standards (name text primary key, val numeric not null, lower_body boolean not null default false);
insert into sim.standards (name, val, lower_body) values
  ('Barbell Bench Press', 80, false), ('Incline Barbell Bench Press', 65, false), ('Dumbbell Bench Press', 30, false),
  ('Incline Dumbbell Press', 26, false), ('Machine Chest Press', 70, false), ('Cable Fly', 17.5, false), ('Pec Deck', 60, false),
  ('Overhead Press', 45, false), ('Seated Dumbbell Shoulder Press', 22, false), ('Machine Shoulder Press', 50, false),
  ('Lateral Raise', 10, false), ('Cable Lateral Raise', 7.5, false), ('Rear Delt Fly', 8, false), ('Cable Rear Delt Fly', 7.5, false),
  ('Face Pull', 25, false), ('Barbell Row', 70, false), ('Dumbbell Row', 32, false), ('Seated Cable Row', 65, false),
  ('Chest-Supported Row', 60, false), ('Lat Pulldown', 65, false), ('Straight-Arm Pulldown', 25, false), ('Shrug', 32, false),
  ('Barbell Curl', 32.5, false), ('Dumbbell Curl', 14, false), ('Hammer Curl', 16, false), ('Cable Curl', 25, false),
  ('Preacher Curl', 27.5, false), ('Triceps Pushdown', 30, false), ('Overhead Triceps Extension', 25, false),
  ('Skull Crusher', 30, false), ('Close-Grip Bench Press', 60, false), ('Cable Crunch', 45, false),
  ('Weighted Pull-up', 10, false), ('Weighted Dip', 15, false),
  ('Pull-up (Bodyweight)', 9, false), ('Chin-up (Bodyweight)', 9, false), ('Dip (Bodyweight)', 11, false),
  ('Push-up (Bodyweight)', 16, false), ('Hanging Leg Raise', 12, false),
  ('Deadlift', 125, true), ('Romanian Deadlift', 85, true), ('Back Squat', 97.5, true), ('Front Squat', 75, true),
  ('Leg Press', 180, true), ('Hack Squat', 105, true), ('Bulgarian Split Squat', 20, true), ('Walking Lunge', 18, true),
  ('Goblet Squat', 28, true), ('Leg Extension', 60, true), ('Lying Leg Curl', 45, true), ('Seated Leg Curl', 50, true),
  ('Hip Thrust', 105, true), ('Hip Abduction Machine', 70, true), ('Standing Calf Raise', 90, true), ('Seated Calf Raise', 50, true),
  ('Glute Kickback Machine', 40, true), ('Cable Glute Kickback', 15, true);

-- A weight that exists in a gym: 1 kg dumbbell steps under 10 kg, then 2; plates and stacks in 2.5s or 5s.
create function sim.gym_weight(p_kg numeric, p_equipment text, p_increment numeric) returns numeric
language sql immutable set search_path = '' as $$
  select case
    when p_equipment = 'dumbbell' and p_kg < 10 then greatest(1, round(p_kg))
    when p_equipment = 'dumbbell' then round(p_kg / 2) * 2
    when p_increment >= 5 then greatest(5, round(p_kg / 5) * 5)
    when p_equipment = 'barbell' then greatest(20, round(p_kg / 2.5) * 2.5)
    else greatest(2.5, round(p_kg / 2.5) * 2.5) end
$$;

-- Workouts in the six days before p_at.
create function sim.recent_workouts(p_user uuid, p_at timestamptz) returns int
language sql stable set search_path = '' as $$
  select count(*)::int from public.workout_sessions
  where user_id = p_user and status <> 'abandoned' and started_at > p_at - interval '6 days 12 hours' and started_at < p_at
$$;

-- Decide the day for everyone who has no agenda for it yet.
create function sim.plan_day(p_day date) returns void
language plpgsql set search_path = '' as $$
declare
  p sim.people;
  v_trains boolean;
  v_missed boolean;
  v_time time;
  v_start timestamptz;
begin
  for p in select * from sim.people s where s.active
      and not exists (select 1 from sim.agenda a where a.user_id = s.user_id and a.day = p_day) loop
    v_trains := extract(isodow from p_day)::int = any (p.train_days)
      -- Sometimes a missed workout is made up the next day.
      or (random() < 0.4 and exists (select 1 from sim.agenda a where a.user_id = p.user_id and a.day = p_day - 1 and a.missed));
    -- Extra workouts earlier in the week are paid back with a rest day.
    v_trains := v_trains and sim.recent_workouts(p.user_id, (p_day + time '12:00') at time zone 'Australia/Melbourne') <= cardinality(p.train_days);
    v_missed := v_trains and random() < case when to_char(p_day, 'MM-DD') = '12-25' then 0.85 else p.miss end;
    v_time := case when extract(isodow from p_day) >= 6 then p.weekend_time else p.weekday_time end;
    -- Mostly close to their usual time, up to 45 minutes either side.
    v_start := (p_day + v_time) at time zone 'Australia/Melbourne' + make_interval(secs => (random() + random() - 1) * 2700);
    insert into sim.agenda (user_id, day, start_at, missed, weigh_at, weight_kg, steps_at, steps)
    values (
      p.user_id, p_day, case when v_trains and not v_missed then v_start end, v_missed,
      case when p.bodyweight is not null and random() < 0.75 then (p_day + time '06:40') at time zone 'Australia/Melbourne' + make_interval(mins => (random() * 100)::int) end,
      round((p.bodyweight + p.drift * (p_day - p.since) / 7.0 + (random() - 0.5))::numeric, 1),
      case when p.steps is not null and random() < 0.8 then (p_day + time '20:45') at time zone 'Australia/Melbourne' + make_interval(mins => (random() * 120)::int) end,
      (p.steps * (0.7 + random() * 0.6))::int
    );
  end loop;
end $$;

-- Begin the person's next workout at p_at and write the script of sets that will follow.
-- Returns the workout, or null if there was nothing to start.
create function sim.start_workout(p_user uuid, p_at timestamptz) returns uuid
language plpgsql set search_path = '' as $$
declare
  p sim.people;
  v_split uuid;
  v_days uuid[];
  v_last uuid;
  v_day uuid;
  v_session uuid := gen_random_uuid();
  v_se uuid;
  v_t timestamptz := p_at + make_interval(secs => 90 + random() * 240);
  v_off boolean := random() < 0.08;     -- a flat day
  v_n int := 0;
  v_count int;
  v_w numeric;
  v_target int;
  v_r int;
  v_first int;
  v_set int;
  v_std sim.standards;
  v_mins int;
  v_rest numeric;
  r record;
begin
  select * into strict p from sim.people where user_id = p_user;
  if exists (select 1 from public.workout_sessions where user_id = p_user and status = 'in_progress') then return null; end if;

  select s.id into v_split from public.training_splits s
  where s.user_id = p_user and s.archived_at is null order by s.sort_order, s.created_at limit 1;
  select array_agg(d.id order by d.sort_order) into v_days from public.workout_days d
  where d.split_id = v_split and d.archived_at is null
    and exists (select 1 from public.planned_exercises pe where pe.workout_day_id = d.id);
  if v_days is null then return null; end if;
  -- The day after the last one finished, so a missed workout is picked up rather than dropped.
  select ws.workout_day_id into v_last from public.workout_sessions ws
  where ws.user_id = p_user and ws.status = 'completed' and ws.workout_day_id = any (v_days)
  order by ws.started_at desc limit 1;
  v_day := v_days[case when v_last is null then p.first_day % array_length(v_days, 1)
                       else array_position(v_days, v_last) % array_length(v_days, 1) end + 1];

  insert into public.workout_sessions (id, user_id, split_id, workout_day_id, name, started_at, status, created_at)
  select v_session, p_user, v_split, d.id, d.name, p_at, 'in_progress', p_at from public.workout_days d where d.id = v_day;

  select count(*) into v_count from public.planned_exercises where workout_day_id = v_day;
  for r in
    select pe.*, e.name as ex_name, e.equipment, e.movement_type, e.reps_only, e.cardio_metrics, e.muscle_groups
    from public.planned_exercises pe join public.exercises e on e.id = pe.exercise_id
    where pe.workout_day_id = v_day order by pe.sort_order
  loop
    v_n := v_n + 1;
    insert into public.session_exercises (session_id, user_id, exercise_id, sort_order, target_sets, min_reps, max_reps, progression_mode, increment_kg, rest_seconds, created_at)
    values (v_session, p_user, r.exercise_id, r.sort_order, r.target_sets, r.min_reps, r.max_reps, r.progression_mode, r.increment_kg, r.rest_seconds, p_at)
    returning id into v_se;
    -- Out of time: the last exercise sometimes gets skipped.
    if v_n = v_count and v_n > 3 and random() < 0.12 then continue; end if;

    if r.cardio_metrics is not null then
      v_mins := (array[12, 15, 15, 20, 20, 25])[1 + floor(random() * 6)::int];
      v_t := v_t + make_interval(mins => v_mins + 2);
      insert into sim.script (session_id, session_exercise_id, user_id, due_at, set_number, duration_sec, distance_km, speed_kmh, incline_pct, level)
      values (v_session, v_se, p_user, v_t, 1, v_mins * 60,
        case when 'distance' = any (r.cardio_metrics) then round((v_mins * (0.14 + random() * 0.03))::numeric, 1) end,
        case when 'speed' = any (r.cardio_metrics) then case when r.ex_name ilike '%walk%' then 5.5 else 9.5 end end,
        case when 'incline' = any (r.cardio_metrics) then (array[8, 10, 12])[1 + floor(random() * 3)::int] end,
        case when 'level' = any (r.cardio_metrics) then 6 + floor(random() * 3) end);
      continue;
    end if;

    -- First time on this lift: their strength against the standard, a little better or worse than usual.
    select * into v_std from sim.standards where name = r.ex_name;
    insert into sim.lifts (user_id, exercise_id, weight, reps)
    select p_user, r.exercise_id,
      case when r.reps_only then 0
           else sim.gym_weight((coalesce(v_std.val, 20)
             * case when coalesce(v_std.lower_body, r.muscle_groups && array['quads', 'hamstrings', 'glutes', 'calves']) then p.lower else p.upper end
             * case when r.max_reps <= 8 then 1.1 when r.min_reps >= 12 then 0.85 else 1 end
             * (0.92 + random() * 0.16))::numeric, r.equipment, r.increment_kg) end,
      case when r.reps_only then greatest(3, round(coalesce(v_std.val, 10) * p.upper * (0.9 + random() * 0.2)))
           else r.min_reps + floor(random() * greatest(1, r.max_reps - r.min_reps))::int end
    on conflict do nothing;
    select weight, reps into v_w, v_target from sim.lifts where user_id = p_user and exercise_id = r.exercise_id;
    if not r.reps_only then v_target := least(r.max_reps, greatest(r.min_reps, v_target)); end if;

    v_set := 0;
    -- Walk over, wait for the station, load it up.
    v_t := v_t + make_interval(secs => 45 + random() * 105);
    -- Seconds of rest between sets: long on heavy compounds, short on isolation work.
    v_rest := p.rest_min / 2.4 * case when r.movement_type <> 'compound' then 80 when r.max_reps <= 8 then 170 else 125 end;
    if p.warmups and v_n = 1 and r.movement_type = 'compound' and v_w >= 40 then
      for i in 1 .. case when v_w >= 80 then 2 else 1 end loop
        v_set := v_set + 1;
        v_t := v_t + make_interval(secs => 40 + random() * 20);
        insert into sim.script (session_id, session_exercise_id, user_id, due_at, set_number, set_type, weight_kg, reps)
        values (v_session, v_se, p_user, v_t, v_set, 'warmup', sim.gym_weight(v_w * (0.3 + 0.25 * i), r.equipment, r.increment_kg), 12 - 4 * (i - 1));
        v_t := v_t + make_interval(secs => 50 + random() * 40);
      end loop;
    end if;

    v_r := greatest(2, v_target - case when v_off then 2 else 0 end);
    v_first := v_r;
    for i in 1 .. r.target_sets loop
      v_set := v_set + 1;
      if i > 1 then
        -- Rest, never quite the same length, and now and then a longer break (water, phone, a chat).
        v_t := v_t + make_interval(secs => v_rest * (0.8 + random() * 0.45) + case when random() < 0.07 then 60 + random() * 120 else 0 end);
        if random() < 0.55 then v_r := greatest(2, v_r - 1); end if;
      end if;
      -- The set itself, about 3 to 4 seconds a rep.
      v_t := v_t + make_interval(secs => 5 + v_r * (3 + random()));
      insert into sim.script (session_id, session_exercise_id, user_id, due_at, set_number, weight_kg, reps)
      values (v_session, v_se, p_user, v_t, v_set, v_w, v_r);
    end loop;

    -- Next time: usually a rep more, and more weight once the top of the range is reached.
    if not v_off then
      if not r.reps_only and v_first >= r.max_reps then
        update sim.lifts set weight = greatest(sim.gym_weight(v_w + r.increment_kg, r.equipment, r.increment_kg), v_w + case when r.equipment = 'dumbbell' then 1 else 0 end), reps = r.min_reps
        where user_id = p_user and exercise_id = r.exercise_id;
      elsif random() < 0.65 then
        update sim.lifts set reps = least(30, v_first + 1) where user_id = p_user and exercise_id = r.exercise_id;
      end if;
    end if;
  end loop;

  insert into sim.sessions (session_id, user_id, finish_at)
  values (v_session, p_user, v_t + make_interval(secs => 30 + random() * 150));
  return v_session;
end $$;

-- Log everything that has fallen due by p_now, and close workouts that are over.
create function sim.log_due(p_now timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  -- A workout that was discarded (or closed some other way) stays closed.
  delete from sim.script s using public.workout_sessions ws where ws.id = s.session_id and ws.status <> 'in_progress';

  with due as (delete from sim.script s where s.due_at <= p_now returning s.*)
  insert into public.sets (id, session_exercise_id, user_id, set_number, set_type, weight_kg, reps, is_completed, completed_at, created_at,
                           duration_sec, distance_km, speed_kmh, incline_pct, level)
  select id, session_exercise_id, user_id, set_number, set_type, weight_kg, reps, true, due_at, due_at,
         duration_sec, distance_km, speed_kmh, incline_pct, level
  from due;

  update public.session_exercises se
  set status = case when exists (select 1 from public.sets x where x.session_exercise_id = se.id) then 'done' else 'skipped' end
  from sim.sessions s join public.workout_sessions ws on ws.id = s.session_id and ws.status = 'in_progress'
  where se.session_id = s.session_id and se.status = 'pending'
    and not exists (select 1 from sim.script q where q.session_exercise_id = se.id)
    and (s.finish_at <= p_now or exists (select 1 from public.sets x where x.session_exercise_id = se.id));

  update public.workout_sessions ws set status = 'completed', completed_at = s.finish_at
  from sim.sessions s
  where ws.id = s.session_id and ws.status = 'in_progress' and s.finish_at <= p_now;
end $$;

-- Keep at least two people training while martyn is looking, 6 am to midnight. Whoever would most
-- plausibly be at the gym goes first: due later today, then those with the fewest recent workouts.
-- Nobody trains twice in a day, so fifteen people can't fill every hour. They are paced over the day,
-- 3 from 6 am rising to all by 11:30 pm: ahead of that pace only one is kept training, or none, so
-- that somebody is left for the evening.
create function sim.ensure_live(p_now timestamptz default now()) returns void
language plpgsql set search_path = '' as $$
declare
  v_local timestamp := p_now at time zone 'Australia/Melbourne';
  v_midnight timestamptz := (v_local::date + 1)::timestamp at time zone 'Australia/Melbourne';
  v_running int;
  v_staying int;
  v_used int;
  v_total int;
  v_pace numeric;
  v_user uuid;
  v_at timestamptz;
  v_session uuid;
  v_late interval;
begin
  if v_local::time < time '06:00' or p_now > v_midnight - interval '5 minutes' then return; end if;
  perform pg_advisory_xact_lock(hashtext('sim.tick'));
  perform sim.plan_day(v_local::date);
  perform sim.log_due(p_now);

  for i in 1 .. 4 loop
    -- Someone about to finish no longer counts, so the next person arrives before they leave.
    select count(*), count(*) filter (where s.finish_at > least(p_now + interval '6 minutes', v_midnight - interval '5 minutes'))
    into v_running, v_staying
    from sim.sessions s join public.workout_sessions ws on ws.id = s.session_id and ws.status = 'in_progress';
    select count(*) filter (where a.started), count(*) into v_used, v_total
    from sim.agenda a join sim.people p on p.user_id = a.user_id and p.active where a.day = v_local::date;
    v_pace := 3 + (v_total - 3) * least(1, extract(epoch from v_local::time - time '06:00') / 63000.0);
    exit when v_staying >= case when v_used < v_pace then 2 when v_used < v_pace + 1 then 1 else 0 end;

    select c.user_id into v_user from (
      select p.user_id, sim.recent_workouts(p.user_id, p_now) as recent, cardinality(p.train_days) as usual,
        a.started as today, not a.started and a.start_at between p_now and p_now + interval '90 minutes' as soon,
        (select max(coalesce(ws.completed_at, ws.started_at)) from public.workout_sessions ws where ws.user_id = p.user_id) as last_at
      from sim.people p join sim.agenda a on a.user_id = p.user_id and a.day = v_local::date
      where p.active and not exists (select 1 from public.workout_sessions ws where ws.user_id = p.user_id and ws.status = 'in_progress')
    ) c
    where not c.today and coalesce(c.last_at < p_now - interval '5 hours', true)
    order by case when c.soon then 0 when c.recent <= c.usual then 1 when c.recent < 6 then 2 else 3 end,
      c.recent - c.usual, random()
    limit 1;
    exit when v_user is null;

    -- Already under way when he opens the app; if he is watching, they walk in and start.
    v_at := p_now - case when v_running >= 2 then interval '0' else make_interval(secs => 180 + random() * 540) end;
    update sim.agenda set started = true, missed = false, start_at = v_at where user_id = v_user and day = v_local::date;
    begin
      v_session := sim.start_workout(v_user, v_at);
      -- Late in the evening they started early enough to be done by midnight.
      select s.finish_at - (v_midnight - make_interval(secs => random() * 180)) into v_late from sim.sessions s where s.session_id = v_session;
      if v_late > interval '0' then
        update public.workout_sessions set started_at = started_at - v_late, created_at = created_at - v_late where id = v_session;
        update public.session_exercises set created_at = created_at - v_late where session_id = v_session;
        update sim.script set due_at = due_at - v_late where session_id = v_session;
        update sim.sessions set finish_at = finish_at - v_late where session_id = v_session;
        update sim.agenda set start_at = start_at - v_late where user_id = v_user and day = v_local::date;
      end if;
    exception when others then
      raise warning 'sim: % could not start: %', v_user, sqlerrm;
    end;
    perform sim.log_due(p_now);
  end loop;

  update public.profiles pr set last_seen_at = p_now from public.workout_sessions ws, sim.sessions s
  where s.session_id = ws.id and ws.status = 'in_progress' and pr.id = ws.user_id;
end $$;

-- martyn's app says "I'm open" when it opens and every minute after, so this runs before he
-- reaches the friends list. A problem here must never get in the way of his app.
create function sim.on_trainer_seen() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform sim.ensure_live(now());
  return null;
exception when others then
  raise warning 'sim: %', sqlerrm;
  return null;
end $$;

-- Runs every 15 seconds, so sets show up close to when they are done.
create function sim.tick(p_now timestamptz default now()) returns void
language plpgsql set search_path = '' as $$
declare
  v_local timestamp := p_now at time zone 'Australia/Melbourne';
  r record;
begin
  if not pg_try_advisory_xact_lock(hashtext('sim.tick')) then return; end if;
  perform sim.plan_day(v_local::date);

  for r in
    select a.user_id, a.day, a.start_at from sim.agenda a join sim.people p on p.user_id = a.user_id and p.active
    where not a.started and a.start_at <= p_now order by a.start_at
  loop
    update sim.agenda set started = true where user_id = r.user_id and day = r.day;
    begin
      perform sim.start_workout(r.user_id, r.start_at);
    exception when others then
      -- One broken plan must not stop everyone else.
      raise warning 'sim: % could not start: %', r.user_id, sqlerrm;
    end;
    perform sim.log_due(p_now);
  end loop;
  perform sim.log_due(p_now);

  with w as (
    update sim.agenda a set weigh_at = null from sim.people p
    where p.user_id = a.user_id and p.active and a.weigh_at <= p_now returning a.user_id, a.day, a.weight_kg
  )
  insert into public.daily_metrics (user_id, day, weight_kg) select user_id, day, weight_kg from w
  on conflict (user_id, day) do update set weight_kg = excluded.weight_kg;
  with s as (
    update sim.agenda a set steps_at = null from sim.people p
    where p.user_id = a.user_id and p.active and a.steps_at <= p_now returning a.user_id, a.day, a.steps
  )
  insert into public.daily_metrics (user_id, day, steps) select user_id, day, steps from s
  on conflict (user_id, day) do update set steps = excluded.steps;

  if exists (select 1 from public.profiles pr where pr.last_seen_at > p_now - interval '90 seconds'
             and pr.id in (select tc.trainer_id from public.trainer_clients tc join sim.people p on p.user_id = tc.client_id)) then
    perform sim.ensure_live(p_now);
  end if;

  -- "Active 5m ago": while training, and a few times over the day.
  update public.profiles pr set last_seen_at = p_now
  from sim.people p
  where pr.id = p.user_id and p.active and (
    exists (select 1 from public.workout_sessions ws where ws.user_id = p.user_id and ws.status = 'in_progress')
    or (v_local::time between time '06:30' and time '22:45' and random() < 0.001));
end $$;

-- Deletes the simulated accounts (and only those), their data, the schedule and this schema.
create function sim.remove_all() returns int
language plpgsql set search_path = '' as $$
declare
  n int;
begin
  perform cron.unschedule('simulated-clients');
  delete from auth.users u using sim.people p where u.id = p.user_id;
  get diagnostics n = row_count;
  drop schema sim cascade;
  return n;
end $$;

revoke all on all functions in schema sim from public;

-- ---------------------------------------------------------------------------
-- The people. Exercises are "name | sets | min-max reps".
-- ---------------------------------------------------------------------------
do $$
declare
  v_trainer uuid;
  v_uid uuid;
  v_split uuid;
  v_day uuid;
  p jsonb;
  d jsonb;
  x text;
  v_dayno int;
  v_exno int;
  part text[];
  r record;
  v_joined timestamptz;
  v_today date := (now() at time zone 'Australia/Melbourne')::date;
  v_people jsonb := $people$[
{"u":"chloe","g":"female","up":0.42,"lo":0.82,"days":[1,2,4,5,6],"t":"06:15","we":"09:00","miss":0.12,"rest":2.2,"wu":true,"bw":61.5,"drift":-0.2,"steps":10500,"first":2,"split":"Booty Builder","plan":[
 {"n":"GLUTES HEAVY","x":["Hip Thrust|4|6-10","Romanian Deadlift|3|8-12","Bulgarian Split Squat|3|8-12","Cable Glute Kickback|3|12-15","Hip Abduction Machine|3|15-20"]},
 {"n":"UPPER PULL","x":["Lat Pulldown|3|8-12","Seated Cable Row|3|10-12","Face Pull|3|12-15","Dumbbell Curl|3|10-12"]},
 {"n":"LEGS & GLUTES","x":["Leg Press|3|10-12","Hip Thrust|3|10-12","Walking Lunge|3|10-12","Seated Leg Curl|3|10-12","Hip Abduction Machine|3|15-20"]},
 {"n":"UPPER PUSH","x":["Seated Dumbbell Shoulder Press|3|8-12","Lateral Raise|4|12-15","Incline Dumbbell Press|3|8-12","Triceps Pushdown|3|10-12","Incline Walk|1|1-1"]},
 {"n":"GLUTE PUMP","x":["Glute Kickback Machine|4|12-15","Goblet Squat|3|12-15","Lying Leg Curl|3|12-15","Hip Abduction Machine|4|15-20","Stairmaster|1|1-1"]}]},
{"u":"jess","g":"female","up":0.36,"lo":0.66,"days":[1,3,5,7],"t":"17:40","we":"10:15","miss":0.18,"rest":2.0,"wu":false,"bw":66.8,"drift":-0.35,"steps":8800,"first":0,"split":"Glutes + PPL","plan":[
 {"n":"LEGS (GLUTES)","x":["Hip Thrust|4|8-12","Bulgarian Split Squat|3|10-12","Leg Press|3|10-15","Hip Abduction Machine|3|15-20","Cable Glute Kickback|3|12-15"]},
 {"n":"PULL","x":["Lat Pulldown|3|10-12","Chest-Supported Row|3|10-12","Rear Delt Fly|3|12-15","Cable Curl|3|10-12","Stairmaster|1|1-1"]},
 {"n":"LEGS (HAMS)","x":["Romanian Deadlift|4|8-12","Seated Leg Curl|3|10-12","Glute Kickback Machine|3|12-15","Hip Abduction Machine|3|15-20","Standing Calf Raise|3|12-15"]},
 {"n":"PUSH","x":["Machine Shoulder Press|3|10-12","Machine Chest Press|3|10-12","Cable Lateral Raise|3|12-15","Overhead Triceps Extension|3|10-12","Incline Walk|1|1-1"]}]},
{"u":"luke","g":"male","up":1.05,"lo":1.0,"days":[1,2,3,4,5,6],"t":"17:15","we":"10:30","miss":0.12,"rest":2.5,"wu":true,"bw":82.4,"drift":0.2,"steps":null,"first":0,"split":"PPL x2","plan":[
 {"n":"PUSH A","x":["Barbell Bench Press|4|5-8","Incline Dumbbell Press|3|8-12","Machine Shoulder Press|3|8-12","Lateral Raise|3|12-15","Triceps Pushdown|3|10-12"]},
 {"n":"PULL A","x":["Barbell Row|4|6-10","Lat Pulldown|3|8-12","Face Pull|3|12-15","Barbell Curl|3|8-12","Hammer Curl|2|10-12"]},
 {"n":"LEGS A","x":["Back Squat|4|5-8","Romanian Deadlift|3|8-12","Leg Extension|3|10-15","Seated Leg Curl|3|10-12","Standing Calf Raise|4|10-15"]},
 {"n":"PUSH B","x":["Overhead Press|4|5-8","Dumbbell Bench Press|3|8-12","Cable Fly|3|10-15","Cable Lateral Raise|3|12-15","Skull Crusher|3|8-12"]},
 {"n":"PULL B","x":["Pull-up (Bodyweight)|3|6-12","Chest-Supported Row|3|8-12","Straight-Arm Pulldown|3|10-15","Rear Delt Fly|3|12-15","Preacher Curl|3|8-12"]},
 {"n":"LEGS B","x":["Leg Press|4|8-12","Hack Squat|3|8-12","Lying Leg Curl|3|10-12","Seated Calf Raise|4|12-15"]}]},
{"u":"tyler","g":"male","up":1.32,"lo":1.25,"days":[1,2,4,5],"t":"05:50","we":"08:00","miss":0.07,"rest":3.0,"wu":true,"bw":94.1,"drift":0.25,"steps":null,"first":1,"split":"Heavy PPL + Upper","plan":[
 {"n":"PUSH","x":["Barbell Bench Press|5|4-6","Overhead Press|3|6-8","Weighted Dip|3|6-10","Lateral Raise|3|10-15"]},
 {"n":"PULL","x":["Deadlift|3|3-6","Barbell Row|4|6-8","Weighted Pull-up|3|5-8","Barbell Curl|3|8-10"]},
 {"n":"LEGS","x":["Back Squat|5|4-6","Leg Press|3|8-10","Lying Leg Curl|3|8-12","Standing Calf Raise|4|8-12"]},
 {"n":"UPPER","x":["Incline Barbell Bench Press|4|6-8","Chest-Supported Row|4|8-10","Seated Dumbbell Shoulder Press|3|8-10","Hammer Curl|3|8-12","Close-Grip Bench Press|3|6-10"]}]},
{"u":"michael","g":"male","up":0.82,"lo":0.78,"days":[1,3,5],"t":"18:30","we":"11:00","miss":0.2,"rest":2.3,"wu":false,"bw":78.9,"drift":-0.3,"steps":7600,"first":0,"split":"PPL","plan":[
 {"n":"PUSH","x":["Machine Chest Press|3|8-12","Incline Dumbbell Press|3|8-12","Machine Shoulder Press|3|8-12","Lateral Raise|3|12-15","Triceps Pushdown|3|10-12"]},
 {"n":"PULL","x":["Lat Pulldown|3|8-12","Seated Cable Row|3|8-12","Face Pull|3|12-15","Dumbbell Curl|3|8-12"]},
 {"n":"LEGS","x":["Leg Press|3|8-12","Leg Extension|3|10-15","Seated Leg Curl|3|10-15","Standing Calf Raise|3|10-15","Cable Crunch|3|10-15"]}]},
{"u":"josh","g":"male","up":0.95,"lo":0.85,"days":[1,2,3,5,6],"t":"16:20","we":"13:00","miss":0.15,"rest":2.2,"wu":true,"bw":76.2,"drift":0.3,"steps":null,"first":3,"split":"PPL + Arms","plan":[
 {"n":"PUSH","x":["Incline Barbell Bench Press|4|6-10","Dumbbell Bench Press|3|8-12","Pec Deck|3|10-15","Lateral Raise|4|12-15"]},
 {"n":"PULL","x":["Lat Pulldown|4|8-12","Dumbbell Row|3|8-12","Cable Rear Delt Fly|3|12-15","Shrug|3|10-12"]},
 {"n":"LEGS","x":["Hack Squat|3|8-12","Romanian Deadlift|3|8-12","Leg Extension|3|12-15","Standing Calf Raise|3|10-15"]},
 {"n":"ARMS","x":["Preacher Curl|4|8-12","Skull Crusher|4|8-12","Hammer Curl|3|10-12","Overhead Triceps Extension|3|10-12","Cable Lateral Raise|3|12-15"]}]},
{"u":"liam","g":"male","up":0.7,"lo":0.66,"days":[2,4,6],"t":"19:10","we":"14:30","miss":0.22,"rest":2.0,"wu":false,"bw":69.5,"drift":0.35,"steps":null,"first":0,"split":"Beginner PPL","plan":[
 {"n":"PUSH","x":["Barbell Bench Press|3|8-12","Machine Shoulder Press|3|8-12","Cable Fly|3|10-15","Triceps Pushdown|3|10-15"]},
 {"n":"PULL","x":["Lat Pulldown|3|8-12","Seated Cable Row|3|8-12","Dumbbell Curl|3|8-12","Rear Delt Fly|2|12-15"]},
 {"n":"LEGS","x":["Goblet Squat|3|8-12","Leg Press|3|10-12","Lying Leg Curl|3|10-12","Seated Calf Raise|3|12-15"]}]},
{"u":"ethan","g":"male","up":1.12,"lo":0.92,"days":[1,2,3,4,6],"t":"12:10","we":"09:40","miss":0.12,"rest":2.0,"wu":true,"bw":79.6,"drift":0,"steps":9300,"first":2,"split":"PPL Upper/Lower","plan":[
 {"n":"PUSH","x":["Dumbbell Bench Press|4|6-10","Weighted Dip|3|6-10","Seated Dumbbell Shoulder Press|3|8-12","Cable Lateral Raise|3|12-15"]},
 {"n":"PULL","x":["Weighted Pull-up|4|5-8","Chest-Supported Row|3|8-12","Face Pull|3|12-15","Cable Curl|3|10-12"]},
 {"n":"LEGS","x":["Front Squat|4|6-8","Lying Leg Curl|4|8-12","Bulgarian Split Squat|3|8-12","Standing Calf Raise|3|10-15"]},
 {"n":"UPPER","x":["Incline Dumbbell Press|3|8-10","Lat Pulldown|3|8-12","Lateral Raise|3|12-15","Hammer Curl|3|10-12","Triceps Pushdown|3|10-12"]},
 {"n":"LOWER","x":["Romanian Deadlift|4|6-10","Leg Press|3|10-12","Leg Extension|3|12-15","Hanging Leg Raise|3|8-15"]}]},
{"u":"ryan","g":"male","up":0.98,"lo":1.08,"days":[2,3,5,7],"t":"06:30","we":"08:45","miss":0.12,"rest":2.6,"wu":true,"bw":86.3,"drift":-0.4,"steps":11200,"first":1,"split":"PPL + Full Body","plan":[
 {"n":"PULL","x":["Deadlift|3|4-6","Seated Cable Row|3|8-12","Lat Pulldown|3|8-12","Hammer Curl|3|8-12"]},
 {"n":"PUSH","x":["Barbell Bench Press|4|6-8","Incline Dumbbell Press|3|8-12","Lateral Raise|3|12-15","Skull Crusher|3|8-12"]},
 {"n":"LEGS","x":["Back Squat|4|6-8","Walking Lunge|3|10-12","Seated Leg Curl|3|10-12","Seated Calf Raise|3|12-15"]},
 {"n":"FULL BODY","x":["Overhead Press|3|6-10","Hack Squat|3|8-12","Dumbbell Row|3|8-12","Cable Crunch|3|10-15","Rowing Machine|1|1-1"]}]},
{"u":"jake","g":"male","up":0.88,"lo":0.7,"days":[1,2,4,5],"t":"20:00","we":"16:00","miss":0.2,"rest":2.1,"wu":false,"bw":null,"drift":0,"steps":null,"first":0,"split":"Chest Heavy PPL","plan":[
 {"n":"CHEST & TRIS","x":["Barbell Bench Press|4|6-10","Incline Barbell Bench Press|3|8-10","Cable Fly|3|10-15","Triceps Pushdown|4|10-12","Dip (Bodyweight)|2|8-15"]},
 {"n":"BACK & BIS","x":["Lat Pulldown|4|8-12","Barbell Row|3|8-10","Barbell Curl|3|8-12","Cable Curl|3|10-15"]},
 {"n":"SHOULDERS","x":["Seated Dumbbell Shoulder Press|4|8-10","Lateral Raise|4|12-15","Pec Deck|3|10-15","Rear Delt Fly|3|12-15"]},
 {"n":"LEGS","x":["Leg Press|4|10-12","Leg Extension|3|12-15","Seated Leg Curl|3|10-12"]}]},
{"u":"nathan","g":"male","up":1.18,"lo":1.12,"days":[1,2,3,5,6],"t":"18:00","we":"09:15","miss":0.1,"rest":2.7,"wu":true,"bw":89.7,"drift":0.15,"steps":null,"first":4,"split":"PPL Power","plan":[
 {"n":"PUSH","x":["Barbell Bench Press|4|4-6","Seated Dumbbell Shoulder Press|3|6-10","Machine Chest Press|3|8-12","Triceps Pushdown|3|8-12"]},
 {"n":"PULL","x":["Barbell Row|4|5-8","Weighted Chin-up|3|5-8","Seated Cable Row|3|8-12","Shrug|3|8-12","Preacher Curl|3|8-10"]},
 {"n":"LEGS","x":["Back Squat|4|4-6","Romanian Deadlift|3|6-10","Leg Extension|3|10-12","Standing Calf Raise|4|8-12"]},
 {"n":"PUSH VOLUME","x":["Incline Dumbbell Press|4|8-12","Machine Shoulder Press|3|8-12","Pec Deck|3|10-15","Lateral Raise|4|12-20","Overhead Triceps Extension|3|10-12"]},
 {"n":"PULL VOLUME","x":["Lat Pulldown|4|8-12","Chest-Supported Row|3|10-12","Face Pull|3|12-15","Hammer Curl|3|10-12"]}]},
{"u":"lachy","g":"male","up":0.92,"lo":0.95,"days":[1,3,4,6],"t":"07:10","we":"10:00","miss":0.17,"rest":2.3,"wu":true,"bw":80.5,"drift":0,"steps":12000,"first":2,"split":"PPL + Conditioning","plan":[
 {"n":"PUSH","x":["Dumbbell Bench Press|3|8-12","Overhead Press|3|6-10","Push-up (Bodyweight)|3|10-20","Lateral Raise|3|12-15"]},
 {"n":"PULL","x":["Pull-up (Bodyweight)|4|6-12","Dumbbell Row|3|8-12","Face Pull|3|12-15","Dumbbell Curl|3|10-12"]},
 {"n":"LEGS","x":["Front Squat|3|6-10","Romanian Deadlift|3|8-10","Walking Lunge|3|10-12","Hanging Leg Raise|3|8-15"]},
 {"n":"CONDITIONING","x":["Goblet Squat|3|12-15","Push-up (Bodyweight)|3|12-20","Rowing Machine|1|1-1"]}]},
{"u":"marcus","g":"male","up":1.45,"lo":1.38,"days":[1,2,3,5,6],"t":"10:20","we":"11:30","miss":0.08,"rest":2.8,"wu":true,"bw":101.8,"drift":0.1,"steps":null,"first":1,"split":"PPL Rest PL","plan":[
 {"n":"PUSH","x":["Incline Barbell Bench Press|4|6-8","Machine Chest Press|4|8-10","Machine Shoulder Press|3|8-10","Cable Lateral Raise|4|12-15","Triceps Pushdown|4|10-12"]},
 {"n":"PULL","x":["Chest-Supported Row|4|8-10","Lat Pulldown|4|8-12","Straight-Arm Pulldown|3|10-15","Cable Rear Delt Fly|3|12-15","Preacher Curl|4|8-12"]},
 {"n":"QUADS","x":["Hack Squat|4|6-10","Leg Press|3|10-12","Leg Extension|4|10-15","Standing Calf Raise|4|8-12"]},
 {"n":"ARMS & DELTS","x":["Seated Dumbbell Shoulder Press|3|8-10","Lateral Raise|4|12-15","Hammer Curl|4|8-12","Skull Crusher|4|8-12"]},
 {"n":"HAMS & BACK","x":["Romanian Deadlift|4|6-10","Seated Leg Curl|4|8-12","Barbell Row|3|8-10","Seated Calf Raise|3|12-15"]}]},
{"u":"ben","g":"male","up":0.76,"lo":0.82,"days":[2,4,7],"t":"17:00","we":"15:15","miss":0.22,"rest":2.2,"wu":false,"bw":91.2,"drift":-0.6,"steps":8200,"first":1,"split":"PPL + Cardio","plan":[
 {"n":"PUSH","x":["Machine Chest Press|3|10-12","Seated Dumbbell Shoulder Press|3|10-12","Cable Fly|3|12-15","Triceps Pushdown|3|12-15","Incline Walk|1|1-1"]},
 {"n":"PULL","x":["Lat Pulldown|3|10-12","Seated Cable Row|3|10-12","Cable Curl|3|12-15","Incline Walk|1|1-1"]},
 {"n":"LEGS","x":["Leg Press|3|10-12","Seated Leg Curl|3|10-12","Leg Extension|3|12-15","Cable Crunch|3|12-15","Stationary Bike|1|1-1"]}]},
{"u":"adrian","g":"male","up":1.02,"lo":0.9,"days":[2,3,5,6,7],"t":"13:30","we":"12:15","miss":0.15,"rest":2.2,"wu":true,"bw":77.7,"drift":0.1,"steps":null,"first":0,"split":"Aesthetic PPL","plan":[
 {"n":"PUSH","x":["Incline Dumbbell Press|4|8-10","Machine Chest Press|3|8-12","Lateral Raise|5|12-20","Cable Fly|3|12-15","Overhead Triceps Extension|3|10-12"]},
 {"n":"PULL","x":["Lat Pulldown|4|8-12","Seated Cable Row|3|8-12","Rear Delt Fly|4|12-15","Preacher Curl|3|8-12","Hammer Curl|3|10-12"]},
 {"n":"LEGS","x":["Bulgarian Split Squat|3|8-12","Leg Press|3|10-12","Lying Leg Curl|3|10-12","Seated Calf Raise|4|12-15"]},
 {"n":"DELTS & ARMS","x":["Machine Shoulder Press|3|8-12","Cable Lateral Raise|4|12-15","Barbell Curl|3|8-12","Triceps Pushdown|3|10-12"]}]}
]$people$;
begin
  select u.id into v_trainer from auth.users u join public.profiles pr on pr.id = u.id
  where u.email = 'martyn@users.workout-tracker.invalid' and pr.is_trainer;
  if v_trainer is null then raise exception 'Trainer account "martyn" not found.'; end if;

  for p in select * from jsonb_array_elements(v_people) loop
    -- Stops here, changing nothing, if a real person already has the username. Nobody knows the
    -- random password; martyn can set one from the client's page if he wants to sign in.
    perform public.sign_up_with_username(p ->> 'u', encode(extensions.gen_random_bytes(24), 'hex'));
    select id into strict v_uid from auth.users where email = (p ->> 'u') || '@users.workout-tracker.invalid';
    insert into sim.people (user_id, username, upper, lower, train_days, weekday_time, weekend_time, miss, rest_min, warmups, bodyweight, drift, steps, first_day, since)
    values (v_uid, p ->> 'u', (p ->> 'up')::numeric, (p ->> 'lo')::numeric,
      (select array_agg(v::int) from jsonb_array_elements_text(p -> 'days') v),
      (p ->> 't')::time, (p ->> 'we')::time, (p ->> 'miss')::numeric, (p ->> 'rest')::numeric, (p ->> 'wu')::boolean,
      (p ->> 'bw')::numeric, (p ->> 'drift')::numeric, (p ->> 'steps')::int, (p ->> 'first')::int, v_today - 7);
    update public.profiles set gender = p ->> 'g' where id = v_uid;
    insert into public.trainer_clients (trainer_id, client_id) values (v_trainer, v_uid);
    insert into public.friendships (requester, addressee, status, responded_at) values (v_uid, v_trainer, 'accepted', now());

    insert into public.training_splits (user_id, name) values (v_uid, p ->> 'split') returning id into v_split;
    v_dayno := 0;
    for d in select * from jsonb_array_elements(p -> 'plan') loop
      insert into public.workout_days (split_id, user_id, name, sort_order) values (v_split, v_uid, d ->> 'n', v_dayno) returning id into v_day;
      v_dayno := v_dayno + 1;
      v_exno := 0;
      for x in select * from jsonb_array_elements_text(d -> 'x') loop
        part := string_to_array(x, '|');
        insert into public.planned_exercises (workout_day_id, user_id, exercise_id, sort_order, target_sets, min_reps, max_reps, increment_kg, rest_seconds)
        select v_day, v_uid, e.id, v_exno, part[2]::int, split_part(part[3], '-', 1)::int, split_part(part[3], '-', 2)::int,
               coalesce(e.default_increment_kg, 2.5), case when e.movement_type = 'compound' then 150 else 90 end
        from public.exercises e where e.user_id is null and e.archived_at is null and e.name = part[1];
        if not found then raise exception 'No library exercise called "%".', part[1]; end if;
        v_exno := v_exno + 1;
      end loop;
    end loop;
  end loop;

  -- The past 7 days, then today up to now. Someone may be mid-workout when this finishes.
  for i in reverse 7 .. 1 loop
    perform sim.plan_day(v_today - i);
  end loop;
  perform sim.tick();
  if (select count(*) from sim.sessions) <> (select count(*) from sim.agenda where started) then
    raise exception 'Some past workouts could not be created.';
  end if;
  update public.profiles pr set last_seen_at = greatest(
      coalesce((select max(coalesce(ws.completed_at, now())) from public.workout_sessions ws where ws.user_id = pr.id), '-infinity'),
      now() - make_interval(mins => 4 + (random() * 600)::int))
  from sim.people s where s.user_id = pr.id;

  -- Join dates spread over the weeks before each person's first workout, at a time people are awake;
  -- the two newest signed up shortly before they first trained.
  for r in
    select p.user_id, f.first_at, (array[0, 0, 1, 1, 2, 3, 4, 5, 6, 8, 9, 11, 12, 14, 16])[row_number() over (order by random())] as gap
    from sim.people p cross join lateral (select min(ws.started_at) as first_at from public.workout_sessions ws where ws.user_id = p.user_id) f
  loop
    v_joined := case when r.gap = 0 then r.first_at - make_interval(secs => 900 + random() * 2400)
      else ((r.first_at at time zone 'Australia/Melbourne')::date - r.gap + time '08:00') at time zone 'Australia/Melbourne' + make_interval(secs => random() * 50400) end;
    update auth.users set created_at = v_joined, email_confirmed_at = v_joined where id = r.user_id;
    update auth.identities set created_at = v_joined where user_id = r.user_id;
    update public.profiles set created_at = v_joined where id = r.user_id;
  end loop;

  -- Only martyn's own "app is open" ping sets it off; nobody else's updates touch it.
  execute format('create trigger sim_trainer_seen after update of last_seen_at on public.profiles
    for each row when (new.id = %L) execute function sim.on_trainer_seen()', v_trainer);
end $$;

-- Keep only an hour of the job's own log.
select cron.schedule('simulated-clients', '15 seconds', $$select sim.tick();
  delete from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'simulated-clients') and end_time < now() - interval '1 hour'$$);

commit;
