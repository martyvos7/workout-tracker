-- RLS isolation tests: User A must never read or modify User B's data.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

-- Two users (profiles are created by trigger).
insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

-- Seed B's data as superuser.
insert into public.training_splits (id, user_id, name) values ('10000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', 'B split');
insert into public.workout_days (id, split_id, user_id, name) values ('20000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', 'B day');
insert into public.exercises (id, user_id, name, is_custom) values ('30000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', 'B secret lift', true);
insert into public.workout_sessions (id, user_id, name) values ('40000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', 'B session');
insert into public.session_exercises (id, session_id, user_id, exercise_id) values ('50000000-0000-0000-0000-0000000000b2', '40000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', '30000000-0000-0000-0000-0000000000b2');
insert into public.sets (id, session_exercise_id, user_id, set_number, weight_kg, reps, is_completed) values ('60000000-0000-0000-0000-0000000000b2', '50000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', 1, 100, 5, true);

-- Act as User A.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);

select is((select count(*)::int from public.profiles), 1, 'A sees only own profile');
select is((select count(*)::int from public.training_splits), 0, 'A cannot read B splits');
select is((select count(*)::int from public.workout_days), 0, 'A cannot read B days');
select is((select count(*)::int from public.workout_sessions), 0, 'A cannot read B sessions');
select is((select count(*)::int from public.session_exercises), 0, 'A cannot read B session exercises');
select is((select count(*)::int from public.sets), 0, 'A cannot read B sets');
select is((select count(*)::int from public.exercises where user_id is not null), 0, 'A cannot read B custom exercises');
select ok((select count(*) from public.exercises where user_id is null) > 0, 'A can read the built-in library');

-- Writes against B's rows silently affect nothing.
update public.sets set reps = 99 where id = '60000000-0000-0000-0000-0000000000b2';
update public.training_splits set name = 'hacked' where id = '10000000-0000-0000-0000-0000000000b2';
delete from public.workout_sessions where id = '40000000-0000-0000-0000-0000000000b2';
update public.profiles set display_name = 'hacked' where id = '00000000-0000-0000-0000-0000000000b2';

-- Inserts that claim B's identity or attach to B's parents are rejected.
select throws_ok($$ insert into public.training_splits (user_id, name) values ('00000000-0000-0000-0000-0000000000b2', 'x') $$, '42501', null, 'A cannot insert a split as B');
select throws_ok($$ insert into public.workout_days (split_id, user_id, name) values ('10000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a1', 'x') $$, '42501', null, 'A cannot add a day to B split');
select throws_ok($$ insert into public.session_exercises (session_id, user_id, exercise_id) values ('40000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a1', (select id from public.exercises where user_id is null limit 1)) $$, '42501', null, 'A cannot add exercises to B session');
select throws_ok($$ insert into public.sets (session_exercise_id, user_id, set_number) values ('50000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a1', 2) $$, '42501', null, 'A cannot add sets to B session');
select throws_ok($$ insert into public.exercises (user_id, name, is_custom) values (null, 'fake library lift', false) $$, '42501', null, 'A cannot add to the global library');

-- A's own flow works.
insert into public.training_splits (id, user_id, name) values ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'A split');
select is((select count(*)::int from public.training_splits), 1, 'A can create and read own split');

-- Back to superuser to verify B's data is untouched.
reset role;
select is((select reps from public.sets where id = '60000000-0000-0000-0000-0000000000b2'), 5, 'B set unchanged');
select is((select name from public.training_splits where id = '10000000-0000-0000-0000-0000000000b2'), 'B split', 'B split unchanged');
select is((select count(*)::int from public.workout_sessions where id = '40000000-0000-0000-0000-0000000000b2'), 1, 'B session not deleted');
select is((select display_name from public.profiles where id = '00000000-0000-0000-0000-0000000000b2'), 'b', 'B profile unchanged');
select is((select count(*)::int from public.exercises where user_id is null and name = 'x'), 0, 'Library unchanged');

select * from finish();
rollback;
