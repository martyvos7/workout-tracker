-- Coach media, cues and program templates (TRN-1, TRN-2, TRN-4).
-- T = trainer with clients C1, C2. U = another trainer with client D. S = plain user.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

insert into auth.users (id, email, aud, role, instance_id) values
  ('00000000-0000-0000-0000-0000000000a1', 't@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a2', 'c1@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a3', 'c2@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b1', 'u@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'd@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c1', 's@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
update public.profiles set is_trainer = true where id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1');
insert into public.trainer_clients (trainer_id, client_id) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a3'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b2');

-- Exercises: a library lift, T's own custom lift, S's private custom lift.
insert into public.exercises (id, user_id, name, is_custom) values
  ('e0000000-0000-0000-0000-000000000001', null, 'Test Library Squat', false),
  ('e0000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'Coach Sled Push', true),
  ('e0000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'Secret Lift', true);
-- Uploaded files (as storage would store them).
insert into storage.objects (bucket_id, name) values
  ('exercise-videos', '00000000-0000-0000-0000-0000000000a1/e0000000-0000-0000-0000-000000000001.mp4'),
  ('exercise-videos', '00000000-0000-0000-0000-0000000000b1/e0000000-0000-0000-0000-000000000001.mp4');

-- ---------------------------------------------------------------------------
-- As trainer T
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);

select lives_ok($$ insert into public.exercise_media (trainer_id, exercise_id, video_url, video_path, cue)
  values ('00000000-0000-0000-0000-0000000000a1', 'e0000000-0000-0000-0000-000000000001', 'https://youtu.be/abc', '00000000-0000-0000-0000-0000000000a1/e0000000-0000-0000-0000-000000000001.mp4', 'Brace first') $$,
  'Trainer sets a video and cue on a library exercise');
select throws_ok($$ insert into public.exercise_media (trainer_id, exercise_id, cue) values ('00000000-0000-0000-0000-0000000000a1', 'e0000000-0000-0000-0000-0000000000c1', 'x') $$,
  '42501', null, 'Trainer cannot add media to a stranger''s custom exercise');
select throws_ok($$ insert into public.exercise_media (trainer_id, exercise_id, cue) values ('00000000-0000-0000-0000-0000000000b1', 'e0000000-0000-0000-0000-0000000000a1', 'x') $$,
  '42501', null, 'Trainer cannot write media as another trainer');
select throws_ok($$ insert into public.exercise_media (trainer_id, exercise_id, video_path) values ('00000000-0000-0000-0000-0000000000a1', 'e0000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1/x.mp4') $$,
  '23514', null, 'Media upload path must be in the trainer''s own folder');
select throws_ok($$ insert into public.exercise_media (trainer_id, exercise_id, video_url) values ('00000000-0000-0000-0000-0000000000a1', 'e0000000-0000-0000-0000-0000000000a1', 'javascript:alert(1)') $$,
  '23514', null, 'Media link must be https');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('exercise-videos', '00000000-0000-0000-0000-0000000000a1/e0000000-0000-0000-0000-0000000000a1.mp4') $$,
  'Trainer uploads into their own folder');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('exercise-videos', '00000000-0000-0000-0000-0000000000b1/hack.mp4') $$,
  '42501', null, 'Trainer cannot upload into another trainer''s folder');

-- T's split for C1 with a cue, saved as a template (a client-side insert in the app).
insert into public.training_splits (id, user_id, name) values ('10000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a2', 'C1 split');
insert into public.workout_days (id, split_id, user_id, name) values ('20000000-0000-0000-0000-0000000000a2', '10000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a2', 'Legs');
insert into public.planned_exercises (workout_day_id, user_id, exercise_id, coach_cue) values ('20000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a2', 'e0000000-0000-0000-0000-000000000001', 'Knees out');
select is((select coach_cue from public.planned_exercises where workout_day_id = '20000000-0000-0000-0000-0000000000a2'), 'Knees out', 'Trainer sets a cue in a client''s plan');

insert into public.program_templates (id, trainer_id, name, data) values ('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'Strength 3x', jsonb_build_object(
  'version', 1, 'split_name', 'Strength 3x', 'days', jsonb_build_array(
    jsonb_build_object('name', 'Day A', 'exercises', jsonb_build_array(
      jsonb_build_object('exercise_id', 'e0000000-0000-0000-0000-000000000001', 'exercise_name', 'Squat', 'target_sets', 5, 'min_reps', 5, 'max_reps', 5, 'progression_mode', 'fixed', 'increment_kg', 2.5, 'rest_seconds', 180, 'coach_cue', 'Sit between the hips', 'focus', 'strength'),
      jsonb_build_object('exercise_id', 'e0000000-0000-0000-0000-0000000000a1', 'exercise_name', 'Coach Sled Push', 'target_sets', 99, 'min_reps', 12, 'max_reps', 8, 'progression_mode', 'bogus', 'increment_kg', 0, 'rest_seconds', 60),
      jsonb_build_object('exercise_id', 'e0000000-0000-0000-0000-0000000000c1', 'exercise_name', 'Secret Lift', 'target_sets', 3, 'min_reps', 8, 'max_reps', 12),
      jsonb_build_object('exercise_id', 'not-a-uuid'))),
    jsonb_build_object('name', '', 'exercises', '[]'::jsonb)))
);
select is((select count(*)::int from public.program_templates), 1, 'Trainer reads own template');

-- Assign to a client: new split, days, planned exercises with cues.
select ok((select public.assign_template('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2')) is not null, 'Trainer assigns a template to their client');
select is((select count(*)::int from public.training_splits where user_id = '00000000-0000-0000-0000-0000000000a2' and name = 'Strength 3x'), 1, 'Client got a new split');
select is((select string_agg(d.name, ',' order by d.sort_order) from public.workout_days d join public.training_splits s on s.id = d.split_id where s.name = 'Strength 3x'), 'Day A,Day 2', 'Days copied in order (blank name filled)');
select is((select coach_cue from public.planned_exercises where exercise_id = 'e0000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-0000000000a2' and target_sets = 5), 'Sit between the hips', 'Targets and cue copied');
select is((select count(*)::int from public.planned_exercises p join public.workout_days d on d.id = p.workout_day_id join public.training_splits s on s.id = d.split_id where s.name = 'Strength 3x'), 2, 'Stranger''s and malformed exercises skipped');
select is((select count(*)::int from public.exercises where user_id = '00000000-0000-0000-0000-0000000000a2' and name = 'Coach Sled Push' and is_custom), 1, 'Trainer custom exercise copied into the client library');
select is((select row(target_sets, min_reps, max_reps, progression_mode, increment_kg::float8)::text from public.planned_exercises p join public.exercises e on e.id = p.exercise_id where e.user_id = '00000000-0000-0000-0000-0000000000a2' and e.name = 'Coach Sled Push'), '(20,12,12,double,2.5)', 'Bad targets clamped to valid values');

select is((select string_agg(p.focus, ',' order by p.sort_order) from public.planned_exercises p join public.workout_days d on d.id = p.workout_day_id join public.training_splits s on s.id = d.split_id where s.name = 'Strength 3x'), 'strength,hypertrophy', 'Focus copied, missing means hypertrophy');
select throws_ok($$ update public.planned_exercises set focus = 'cardio' where user_id = '00000000-0000-0000-0000-0000000000a2' $$,
  '23514', null, 'Focus is strength or hypertrophy');

-- A second assign reuses the copied custom exercise instead of duplicating it.
select lives_ok($$ select public.assign_template('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2') $$, 'Assigning twice works');
select is((select count(*)::int from public.exercises where user_id = '00000000-0000-0000-0000-0000000000a2' and name = 'Coach Sled Push'), 1, 'Copied custom exercise reused');

-- Editing the client's copy leaves the template alone.
update public.planned_exercises set coach_cue = 'Changed' where user_id = '00000000-0000-0000-0000-0000000000a2' and exercise_id = 'e0000000-0000-0000-0000-000000000001';
select is((select data -> 'days' -> 0 -> 'exercises' -> 0 ->> 'coach_cue' from public.program_templates), 'Sit between the hips', 'Template unchanged after editing the copy');

select throws_ok($$ select public.assign_template('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b2') $$,
  '42501', null, 'Trainer cannot assign to someone else''s client');
select throws_ok($$ select public.assign_template('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1') $$,
  '42501', null, 'Trainer cannot assign to a non-client');

-- ---------------------------------------------------------------------------
-- As client C1
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select is((select count(*)::int from public.program_templates), 0, 'Client cannot read trainer templates');
select is((select cue from public.exercise_media), 'Brace first', 'Client reads their trainer''s media');
select is((select count(*)::int from storage.objects where bucket_id = 'exercise-videos'), 2, 'Client reads their trainer''s video files only');
select throws_ok($$ insert into public.exercise_media (trainer_id, exercise_id, cue) values ('00000000-0000-0000-0000-0000000000a2', 'e0000000-0000-0000-0000-000000000001', 'x') $$,
  '42501', null, 'Client (not a trainer) cannot add media');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('exercise-videos', '00000000-0000-0000-0000-0000000000a1/x.mp4') $$,
  '42501', null, 'Client cannot upload into the trainer''s folder');
select throws_ok($$ select public.assign_template('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2') $$,
  '42501', null, 'Client cannot assign templates');
select throws_ok($$ update public.exercises set video_url = 'http://example.com/v' where id = (select id from public.exercises where user_id = '00000000-0000-0000-0000-0000000000a2' limit 1) $$,
  '23514', null, 'Exercise video link must be https');

-- ---------------------------------------------------------------------------
-- As trainer U and their client D
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
select is((select count(*)::int from public.program_templates) + (select count(*)::int from public.exercise_media), 0, 'Other trainer reads no templates or media');
select throws_ok($$ select public.assign_template('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b2') $$,
  'P0002', null, 'Other trainer cannot assign someone else''s template');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is((select count(*)::int from public.exercise_media), 0, 'Other trainer''s client reads none of T''s media');
select is((select count(*)::int from storage.objects where name like '00000000-0000-0000-0000-0000000000a1/%'), 0, 'Other trainer''s client reads none of T''s files');

-- Plain user S cannot create templates.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
select throws_ok($$ insert into public.program_templates (trainer_id, name, data) values ('00000000-0000-0000-0000-0000000000c1', 'x', '{"days":[]}') $$,
  '42501', null, 'Non-trainer cannot save templates');

select * from finish();
rollback;
