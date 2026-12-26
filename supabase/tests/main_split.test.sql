-- Main split (one per user) and the weekdays of workout days: defaults, limits, and who may change them.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- f1 = trainer of a1, b1 = a user on their own.
insert into auth.users (id, email, aud, role, instance_id, raw_user_meta_data)
select ('00000000-0000-0000-0000-0000000000' || k)::uuid, n || '@users.workout-tracker.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', jsonb_build_object('username', n)
from (values ('f1', 'coach1'), ('a1', 'anna'), ('b1', 'ben')) v(k, n);
update public.profiles set is_trainer = true, trainer_mode = true where id::text ~ 'f1$';
insert into public.trainer_clients (trainer_id, client_id) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1');
create function pg_temp.be(k text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000' || k, 'role', 'authenticated')::text, true) $$;
create function pg_temp.u(k text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000000' || k)::uuid $$;
-- Names of a user's main splits (null = none).
create function pg_temp.main(k text) returns text language sql as $$
  select string_agg(name, ',' order by name) from public.training_splits where user_id = pg_temp.u(k) and is_main $$;

insert into public.training_splits (id, user_id, name) values
  ('10000000-0000-0000-0000-0000000000a1', pg_temp.u('a1'), 'A one'),
  ('10000000-0000-0000-0000-0000000000a2', pg_temp.u('a1'), 'A two'),
  ('10000000-0000-0000-0000-0000000000b1', pg_temp.u('b1'), 'B one'),
  ('10000000-0000-0000-0000-0000000000b2', pg_temp.u('b1'), 'B two');
insert into public.workout_days (id, split_id, user_id, name) values
  ('20000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-0000000000a1', pg_temp.u('a1'), 'A day'),
  ('20000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-0000000000b1', pg_temp.u('b1'), 'B day');

-- ---------------------------------------------------------------- defaults
select is((select count(*)::int from public.training_splits where is_main), 0, 'a new split is not the main one');
select is((select count(*)::int from public.workout_days where weekdays <> '{}'), 0, 'a new day has no weekdays');
update public.training_splits set is_main = true where id = '10000000-0000-0000-0000-0000000000b1';
update public.workout_days set weekdays = '{2}' where id = '20000000-0000-0000-0000-0000000000b1';

-- ---------------------------------------------------------------- my own main split
set local role authenticated;
select pg_temp.be('a1');
update public.training_splits set is_main = true where id = '10000000-0000-0000-0000-0000000000a1';
select is(pg_temp.main('a1'), 'A one', 'I pick a main split');
select lives_ok($$ update public.training_splits set is_main = true where id = '10000000-0000-0000-0000-0000000000a2' $$, 'picking another one works');
select is(pg_temp.main('a1'), 'A two', 'and takes it away from the first');
update public.training_splits set name = 'A renamed', sort_order = 5 where id = '10000000-0000-0000-0000-0000000000a2';
select is(pg_temp.main('a1'), 'A renamed', 'renaming and moving it keeps it main');
update public.training_splits set is_main = true where id = '10000000-0000-0000-0000-0000000000a2';
select is(pg_temp.main('a1'), 'A renamed', 'picking it again keeps it main');
update public.training_splits set name = 'A first' where id = '10000000-0000-0000-0000-0000000000a1';
select is(pg_temp.main('a1'), 'A renamed', 'editing another split changes nothing');
select lives_ok(format('insert into public.training_splits (id, user_id, name, is_main) values (%L, %L, %L, true)', '10000000-0000-0000-0000-0000000000a3', pg_temp.u('a1'), 'A three'), 'a new split can start as the main one');
select is(pg_temp.main('a1'), 'A three', 'and replaces the old one');
update public.training_splits set is_main = false where id = '10000000-0000-0000-0000-0000000000a3';
select is(pg_temp.main('a1'), null, 'I can have no main split');
update public.training_splits set is_main = true where id = '10000000-0000-0000-0000-0000000000a1';

-- ---------------------------------------------------------------- weekdays
select lives_ok($$ update public.workout_days set weekdays = '{1,4,7}' where id = '20000000-0000-0000-0000-0000000000a1' $$, 'Monday to Sunday are 1 to 7');
select is((select weekdays from public.workout_days where id = '20000000-0000-0000-0000-0000000000a1'), '{1,4,7}'::smallint[], 'and are saved');
select throws_ok($$ update public.workout_days set weekdays = '{0}' $$, '23514', null, 'no weekday 0');
select throws_ok($$ update public.workout_days set weekdays = '{1,8}' $$, '23514', null, 'no weekday 8');
select throws_ok($$ update public.workout_days set weekdays = '{1,null}' $$, '23514', null, 'no empty weekday');
select throws_ok($$ update public.workout_days set weekdays = null $$, '23502', null, 'the list itself is never null');

-- ---------------------------------------------------------------- not someone else's
update public.training_splits set is_main = true where id = '10000000-0000-0000-0000-0000000000b2';
update public.training_splits set is_main = false where id = '10000000-0000-0000-0000-0000000000b1';
update public.workout_days set weekdays = '{5}' where id = '20000000-0000-0000-0000-0000000000b1';
select throws_ok(format('insert into public.training_splits (user_id, name, is_main) values (%L, %L, true)', pg_temp.u('b1'), 'x'), '42501', null, 'no main split for someone else');
select throws_ok($$ select public.only_one_main_split() $$, '42501', null, 'the trigger function is closed');
reset role;
select is(pg_temp.main('b1'), 'B one', 'their main split is untouched');
select is((select weekdays from public.workout_days where id = '20000000-0000-0000-0000-0000000000b1'), '{2}'::smallint[], 'and so are their weekdays');

-- ---------------------------------------------------------------- trainer
set local role authenticated;
select pg_temp.be('f1');
select is(pg_temp.main('a1'), 'A first', 'trainer sees the client''s main split');
select lives_ok($$ update public.training_splits set is_main = true where id = '10000000-0000-0000-0000-0000000000a2' $$, 'trainer picks another one');
update public.workout_days set weekdays = '{3}' where id = '20000000-0000-0000-0000-0000000000a1';
update public.training_splits set is_main = true where id = '10000000-0000-0000-0000-0000000000b2';
update public.workout_days set weekdays = '{6}' where id = '20000000-0000-0000-0000-0000000000b1';
reset role;
select is(pg_temp.main('a1'), 'A renamed', 'it replaces the client''s old one');
select is((select weekdays from public.workout_days where id = '20000000-0000-0000-0000-0000000000a1'), '{3}'::smallint[], 'trainer sets the client''s weekdays');
select is(pg_temp.main('b1'), 'B one', 'not for someone who is not their client');
select is((select weekdays from public.workout_days where id = '20000000-0000-0000-0000-0000000000b1'), '{2}'::smallint[], 'nor their weekdays');

select * from finish();
rollback;
