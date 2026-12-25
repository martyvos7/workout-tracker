-- Trainer follows, edits and discards a client's running workout.
-- A is T's client, B is T2's client, C has no trainer.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c1', 'c@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c3', 't@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000d4', 't2@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
insert into public.trainer_clients (trainer_id, client_id) values
  ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000b2');
update public.profiles set is_trainer = true where id in (select trainer_id from public.trainer_clients);
insert into public.exercises (id, name) values ('30000000-0000-0000-0000-000000000001', 'Live test press');
insert into public.workout_sessions (id, user_id, name) values
  ('40000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'A push'),
  ('40000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', 'B push'),
  ('40000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'C push');
insert into public.session_exercises (id, session_id, user_id, exercise_id) values
  ('50000000-0000-0000-0000-0000000000a1', '40000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', '30000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-0000000000b2', '40000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', '30000000-0000-0000-0000-000000000001');
insert into public.sets (id, session_exercise_id, user_id, set_number, weight_kg, reps, is_completed) values
  ('60000000-0000-0000-0000-0000000000a1', '50000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 1, 50, 8, true),
  ('60000000-0000-0000-0000-0000000000b2', '50000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', 1, 70, 5, true);

set local role authenticated;

-- ---------------------------------------------------------------- trainer T
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is(public.trainer_live_workout('00000000-0000-0000-0000-0000000000a1') #>> '{snapshot,items,0,sets,0,weight_kg}', '50.000', 'T sees saved sets before the phone posts anything');
select throws_ok($$ select public.trainer_live_workout('00000000-0000-0000-0000-0000000000b2') $$, '42501', null, 'T cannot see B live');
select throws_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000b2', '[{"set_id":"60000000-0000-0000-0000-0000000000b2","weight_kg":1}]') $$, '42501', null, 'T cannot edit B');
select throws_ok($$ select public.trainer_discard_live_workout('40000000-0000-0000-0000-0000000000b2') $$, '42501', null, 'T cannot discard B');
select throws_ok($$ select * from public.live_workouts $$, '42501', null, 'snapshots are not readable directly');
select throws_ok($$ select * from public.live_workout_edits $$, '42501', null, 'edits are not readable directly');
select lives_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1',
  '[{"set_id":"60000000-0000-0000-0000-0000000000a1","weight_kg":55},{"set_id":"61000000-0000-0000-0000-0000000000a1","reps":6}]') $$, 'T edits a saved and an unsaved set');
select is((select weight_kg from public.sets where id = '60000000-0000-0000-0000-0000000000a1'), 55::numeric(8,3), 'saved set changes straight away');
select is((select reps from public.sets where id = '60000000-0000-0000-0000-0000000000a1'), 8, 'its reps stay');
select throws_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1', '[{"set_id":"60000000-0000-0000-0000-0000000000a1","reps":0}]') $$, '23514', null, 'zero reps rejected');
-- An edit in A's workout that names B's set must not touch B.
select lives_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1', '[{"set_id":"60000000-0000-0000-0000-0000000000b2","weight_kg":1}]') $$, 'edit naming another set is harmless');

-- Adding sets and exercises.
insert into public.exercises (user_id, name, is_custom) values ('00000000-0000-0000-0000-0000000000c3', 'T own lift', true);
select is(public.trainer_live_workout('00000000-0000-0000-0000-0000000000a1') #>> '{snapshot,items,0,target,max_reps}', '12', 'T sees the target');
select lives_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1',
  '[{"set_id":"62000000-0000-0000-0000-0000000000a1","item_id":"50000000-0000-0000-0000-0000000000a1","weight_kg":55,"reps":8},{"exercise_id":"30000000-0000-0000-0000-000000000001"}]') $$, 'T adds a set and an exercise');
select is(public.trainer_live_workout('00000000-0000-0000-0000-0000000000a1') #>> '{edits,4,exercise_name}', 'Live test press', 'the waiting exercise has its name');
select throws_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1',
  jsonb_build_array(jsonb_build_object('exercise_id', (select id from public.exercises where name = 'T own lift')))) $$, '42501', null, 'not an exercise the client cannot see');
select throws_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1', '[{"item_id":"50000000-0000-0000-0000-0000000000a1","weight_kg":55,"reps":8}]') $$, '23514', null, 'a new set needs an id');
select throws_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1', '[{"set_id":"62000000-0000-0000-0000-0000000000a1","exercise_id":"30000000-0000-0000-0000-000000000001"}]') $$, '23514', null, 'one kind per edit');
select throws_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1', '[{"set_id":"62000000-0000-0000-0000-0000000000a1"}]') $$, '23514', null, 'an empty change is rejected');
select throws_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000b2', '[{"exercise_id":"30000000-0000-0000-0000-000000000001"}]') $$, '42501', null, 'T cannot add to B');
select throws_ok($$ select public._pending_live_edits('40000000-0000-0000-0000-0000000000a1') $$, '42501', null, 'helper stays private');

-- ---------------------------------------------------------------- client A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1', '[]') $$, '42501', null, 'A client cannot use the trainer functions');
select is(jsonb_array_length(public.sync_live_workout('40000000-0000-0000-0000-0000000000a1', 0, '{"current":0,"items":[]}') -> 'edits'), 5, 'A gets all waiting edits');
select is(jsonb_array_length(public.sync_live_workout('40000000-0000-0000-0000-0000000000a1', 0) -> 'edits'), 5, 'they stay until acknowledged');
select is(jsonb_array_length(public.sync_live_workout('40000000-0000-0000-0000-0000000000a1', 9223372036854775807) -> 'edits'), 0, 'acknowledged edits are gone');
select is(public.sync_live_workout('40000000-0000-0000-0000-0000000000b2', 0, '{"current":9,"items":[]}') ->> 'stored', 'false', 'A cannot post into B workout');

-- ---------------------------------------------------------------- C has no trainer
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
select is(public.sync_live_workout('40000000-0000-0000-0000-0000000000c1', 0, '{"current":0,"items":[]}') ->> 'watching', 'false', 'without a trainer nothing is shared');

-- ---------------------------------------------------------------- T discards A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is(public.trainer_live_workout('00000000-0000-0000-0000-0000000000a1') -> 'snapshot' -> 'items', '[]'::jsonb, 'T now sees the posted snapshot');
select lives_ok($$ select public.trainer_discard_live_workout('40000000-0000-0000-0000-0000000000a1') $$, 'T discards A workout');
select is(public.trainer_live_workout('00000000-0000-0000-0000-0000000000a1'), null, 'no longer live');
select throws_ok($$ select public.trainer_edit_live_sets('40000000-0000-0000-0000-0000000000a1', '[]') $$, '55000', null, 'an ended workout cannot be edited live');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is(public.sync_live_workout('40000000-0000-0000-0000-0000000000a1', 0) ->> 'discarded', 'true', 'A is told');
-- A phone that was offline replays its queue.
select lives_ok($$ insert into public.workout_sessions (id, user_id, name, status, completed_at) values
  ('40000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'A push', 'completed', now())
  on conflict (id) do update set status = excluded.status, completed_at = excluded.completed_at $$, 'late finish is accepted');
select is((select status from public.workout_sessions where id = '40000000-0000-0000-0000-0000000000a1'), 'abandoned', 'but it stays discarded');

-- B finishes normally.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is(public.sync_live_workout('40000000-0000-0000-0000-0000000000b2', 0, '{"current":0,"items":[]}') ->> 'stored', 'true', 'B posts a snapshot');
select lives_ok($$ update public.workout_sessions set status = 'completed', completed_at = now() where id = '40000000-0000-0000-0000-0000000000b2' $$, 'B finishes');

reset role;
select is((select weight_kg from public.sets where id = '60000000-0000-0000-0000-0000000000b2'), 70::numeric(8,3), 'B set untouched by T');
select is((select count(*)::int from public.live_workouts), 0, 'snapshots are cleared when workouts end');
select is((select count(*)::int from public.live_workout_edits), 0, 'edits are cleared when workouts end');
select * from finish();
rollback;
