-- Only a client's own trainer can change a workout score. A is T's client; B is A's friend.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c3', 't@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
update public.profiles set is_trainer = true where id = '00000000-0000-0000-0000-0000000000c3';
update public.profiles set show_ratings = true where id = '00000000-0000-0000-0000-0000000000a1';
insert into public.trainer_clients (trainer_id, client_id) values ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1');
insert into public.friendships (requester, addressee, status) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b2', 'accepted');
insert into public.workout_sessions (id, user_id, name, status, started_at) values
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'Push', 'completed', now() - interval '1 day'),
  ('22222222-2222-4222-8222-222222222222', '00000000-0000-0000-0000-0000000000a1', 'Pull', 'in_progress', now()),
  ('33333333-3333-4333-8333-333333333333', '00000000-0000-0000-0000-0000000000b2', 'Legs', 'completed', now());

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$ select public.trainer_set_workout_score('11111111-1111-4111-8111-111111111111', 100) $$, '42501', null, 'A cannot change their own');
select throws_ok($$ insert into public.trainer_workout_scores (session_id, user_id, score) values ('11111111-1111-4111-8111-111111111111', '00000000-0000-0000-0000-0000000000a1', 100) $$, '42501', null, 'nor write it directly');
select public.submit_workout_scores('[{"id":"11111111-1111-4111-8111-111111111111","score":60}]');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is((select score::int from public.friend_workout_scores('00000000-0000-0000-0000-0000000000a1')), 60, 'the friend sees the calculated score');
select throws_ok($$ select public.trainer_set_workout_score('11111111-1111-4111-8111-111111111111', 100) $$, '42501', null, 'a friend cannot change it');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select lives_ok($$ select public.trainer_set_workout_score('11111111-1111-4111-8111-111111111111', 80) $$, 'T changes it');
select lives_ok($$ select public.trainer_set_workout_score('11111111-1111-4111-8111-111111111111', 85) $$, 'and again');
select is((select score::int from public.trainer_workout_scores), 85, 'T reads it back');
select throws_ok($$ select public.trainer_set_workout_score('11111111-1111-4111-8111-111111111111', 101) $$, '22023', null, 'at most 100');
select throws_ok($$ select public.trainer_set_workout_score('22222222-2222-4222-8222-222222222222', 80) $$, '42501', null, 'not a running workout');
select throws_ok($$ select public.trainer_set_workout_score('33333333-3333-4333-8333-333333333333', 80) $$, '42501', null, 'not someone else''s client');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select score::int from public.trainer_workout_scores), 85, 'A sees the new score');
select public.submit_workout_scores('[{"id":"11111111-1111-4111-8111-111111111111","score":61}]');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is((select score::int from public.friend_workout_scores('00000000-0000-0000-0000-0000000000a1')), 85, 'the friend sees it too, also after A''s app recalculates');
select is((select count(*)::int from public.trainer_workout_scores), 0, 'the friend cannot read the table');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select lives_ok($$ select public.trainer_set_workout_score('11111111-1111-4111-8111-111111111111', null) $$, 'T undoes it');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is((select score::int from public.friend_workout_scores('00000000-0000-0000-0000-0000000000a1')), 61, 'the calculated score is back');

reset role;
select set_config('request.jwt.claims', '', true);
update public.profiles set is_trainer = false where id = '00000000-0000-0000-0000-0000000000c3';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select throws_ok($$ select public.trainer_set_workout_score('11111111-1111-4111-8111-111111111111', 80) $$, '42501', null, 'a paused trainer cannot');
select * from finish();
rollback;
