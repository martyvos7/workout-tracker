-- Trainer accounts (approve, pause, password), brand, join link, labels, message to many, sign-up limits.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 0a = admin, f1/f2 = trainers, a1/a2 = clients of f1, b1 = client of f2, c1/c2 = nobody's.
insert into auth.users (id, email, aud, role, instance_id, raw_user_meta_data)
select ('00000000-0000-0000-0000-0000000000' || k)::uuid, n || '@users.workout-tracker.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', jsonb_build_object('username', n)
from (values ('0a', 'boss'), ('f1', 'coach1'), ('f2', 'coach2'), ('a1', 'anna'), ('a2', 'abe'), ('b1', 'ben'), ('c1', 'cleo'), ('c2', 'carl')) v(k, n);
insert into public.app_admins values ('00000000-0000-0000-0000-00000000000a');
update public.profiles set is_trainer = true, trainer_mode = true where id::text ~ '(f1|f2)$';
insert into public.trainer_clients (trainer_id, client_id) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000b1');
create function pg_temp.be(k text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000' || k, 'role', 'authenticated')::text, true) $$;
create function pg_temp.u(k text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000000' || k)::uuid $$;

-- ---------------------------------------------------------------- anon
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*)::int from public.join_info('nope')), 0, 'anon: unknown link shows nothing');
select throws_ok($$ select public.join_trainer('x') $$, '42501', null, 'anon cannot join');
select throws_ok($$ select * from public.admin_trainers() $$, '42501', null, 'anon cannot list trainers');
select throws_ok($$ select * from public.trainer_brands $$, '42501', null, 'anon cannot read brands');
reset role;

-- ---------------------------------------------------------------- not an admin
set local role authenticated;
select pg_temp.be('f1');
select throws_ok($$ select * from public.admin_trainers() $$, '42501', null, 'trainer cannot list trainers');
select throws_ok($$ select public.admin_set_trainer('cleo', true) $$, '42501', null, 'trainer cannot make trainers');
select throws_ok($$ select public.admin_set_trainer_password('coach2', 'longenough1') $$, '42501', null, 'trainer cannot reset passwords');
select throws_ok($$ select * from public.trainer_status $$, '42501', null, 'status table is closed');
select throws_ok($$ select * from public._active_trainer_clients $$, '42501', null, 'link view is closed');

-- ---------------------------------------------------------------- asking to become a trainer
select pg_temp.be('c1');
select is(public.my_trainer_request(), 'none', 'no request yet');
select public.request_trainer();
select public.request_trainer();
select is(public.my_trainer_request(), 'waiting', 'request waits');
update public.profiles set is_trainer = true where id = pg_temp.u('c1');
select is((select is_trainer from public.profiles where id = pg_temp.u('c1')), false, 'nobody makes themselves a trainer');

select pg_temp.be('0a');
select is((select string_agg(username || ':' || status || ':' || clients, ',') from public.admin_trainers()), 'cleo:waiting:0,coach1:active:2,coach2:active:1', 'admin sees trainers and requests');
select public.admin_set_trainer('Cleo', true);
select is((select status from public.admin_trainers() where username = 'cleo'), 'active', 'approved');
select throws_ok($$ select public.admin_set_trainer('ghost', true) $$, 'P0002', null, 'unknown username');
select throws_ok($$ select public.admin_set_trainer('boss', false) $$, '22023', null, 'an admin cannot be paused');
select public.admin_set_trainer_password('coach2', 'brand-new-1');
select throws_ok($$ select public.admin_set_trainer_password('anna', 'brand-new-1') $$, '42501', null, 'no password reset for clients');
select throws_ok($$ select public.admin_set_trainer_password('coach2', 'short') $$, '22023', null, 'no short passwords');
reset role;
select is((select encrypted_password = extensions.crypt('brand-new-1', encrypted_password) from auth.users where id = pg_temp.u('f2')), true, 'the new password works');
insert into public.training_splits (user_id, name) values (pg_temp.u('a1'), 'PPL');
insert into public.workout_sessions (id, user_id, name, status) values ('00000000-0000-0000-0000-00000000aa01', pg_temp.u('a1'), 'Push', 'in_progress');
set local role authenticated;

-- ---------------------------------------------------------------- pause
select pg_temp.be('f1');
select is((select count(*)::int from public.training_splits), 1, 'trainer sees the client plan');
select is((select count(*)::int from public.trainer_clients_overview()), 2, 'and the client list');
select ok(public.trainer_live_workout(pg_temp.u('a1')) is not null, 'and the live workout');
select pg_temp.be('0a');
select public.admin_set_trainer('coach1', false);
select is((select status || clients from public.admin_trainers() where username = 'coach1'), 'paused2', 'paused, clients kept');
select pg_temp.be('f1');
select is(public.my_trainer_request(), 'paused', 'they can see it');
select public.request_trainer(false);
select public.request_trainer();
select is(public.my_trainer_request(), 'paused', 'and cannot undo it');
select is((select trainer_mode from public.profiles where id = pg_temp.u('f1')), false, 'Trainer mode is off');
select is((select count(*)::int from public.training_splits), 0, 'paused: no client plans');
select is((select count(*)::int from public.trainer_clients_overview()), 0, 'paused: no client list');
select is((select count(*)::int from public.trainer_clients_last_seen()), 0, 'paused: no last seen');
select throws_ok(format('select public.trainer_live_workout(%L)', pg_temp.u('a1')), '42501', null, 'paused: no live workout');
select throws_ok(format('select public.trainer_set_client_password(%L, %L)', pg_temp.u('a1'), 'x'), '42501', null, 'paused: no client passwords');
select throws_ok($$ select public.trainer_edit_live_sets('00000000-0000-0000-0000-00000000aa01', '[]') $$, '42501', null, 'paused: no live edits');
select throws_ok(format('select public.message_clients(array[%L]::uuid[], %L)', pg_temp.u('a1'), 'x'), '42501', null, 'paused: no message to many');
select pg_temp.be('0a');
select public.admin_set_trainer('coach1', true);
select pg_temp.be('f1');
select is((select count(*)::int from public.trainer_clients_overview()), 2, 'back after the pause');

-- ---------------------------------------------------------------- brand
insert into public.trainer_brands (trainer_id, name, welcome) values (pg_temp.u('f1'), 'Iron House', 'Welcome!');
select throws_ok(format('insert into public.trainer_brands (trainer_id, name) values (%L, %L)', pg_temp.u('f2'), 'x'), '42501', null, 'only my own brand');
select throws_ok($$ update public.trainer_brands set logo = 'data:image/svg+xml;base64,AAAA' $$, '23514', null, 'no svg logos');
select throws_ok($$ update public.trainer_brands set logo = 'https://evil.example/x.png' $$, '23514', null, 'no outside logos');
update public.trainer_brands set logo = 'data:image/png;base64,AAAA';
select pg_temp.be('a1');
select is((select name from public.trainer_brands), 'Iron House', 'client sees their trainer''s brand');
update public.trainer_brands set name = 'Hacked';
select is((select name from public.trainer_brands), 'Iron House', 'and cannot change it');
select throws_ok(format('insert into public.trainer_brands (trainer_id, name) values (%L, %L)', pg_temp.u('a1'), 'x'), '42501', null, 'no brand without a trainer account');
select pg_temp.be('b1');
select is((select count(*)::int from public.trainer_brands), 0, 'other trainers'' clients do not');

-- ---------------------------------------------------------------- reusable link
select pg_temp.be('c2');
select throws_ok($$ select public.my_join_link() $$, '42501', null, 'only trainers have a link');
select pg_temp.be('f1');
select set_config('t.tok', public.my_join_link(), true);
select is(public.my_join_link(), current_setting('t.tok'), 'the link stays the same');
select throws_ok(format('select public.join_trainer(%L)', current_setting('t.tok')), '22023', null, 'not my own link');
set local role anon;
select is((select reusable::text || trainer_username || brand_name from public.join_info(current_setting('t.tok'))), 'truecoach1Iron House', 'anon sees the brand on the invite page');
set local role authenticated;
select pg_temp.be('c2');
select is(public.join_trainer(current_setting('t.tok')), 'requested', 'joining asks first');
select is((select trainer_username from public.my_join_request()), 'Iron House', 'I see who I wait for');
select is((select count(*)::int from public.trainer_clients), 0, 'not linked yet');
select pg_temp.be('f2');
select is((select count(*)::int from public.list_join_requests()), 0, 'other trainers do not see the request');
select throws_ok(format('select public.answer_join_request(%L, true)', pg_temp.u('c2')), 'P0002', null, 'nor accept it');
select pg_temp.be('b1');
select throws_ok(format('select public.join_trainer(%L)', current_setting('t.tok')), '23505', null, 'someone with a trainer cannot ask');
select pg_temp.be('f1');
select is((select username from public.list_join_requests()), 'carl', 'trainer sees who waits');
select is((select count(*)::int from public.profiles where id = pg_temp.u('c2')), 0, 'but not their profile yet');
select public.answer_join_request(pg_temp.u('c2'), true);
select is((select count(*)::int from public.trainer_clients_overview()), 3, 'accepted');
select isnt(public.my_join_link(true), current_setting('t.tok'), 'a new link');
select is((select count(*)::int from public.join_info(current_setting('t.tok'))), 0, 'kills the old one');
select set_config('t.once', (select token from public.create_invite('x')), true);
-- take back + decline + one-time link
select set_config('t.tok', public.my_join_link(), true);
select pg_temp.be('0a');
select is(public.join_trainer(current_setting('t.tok')), 'requested', 'asks');
delete from public.join_requests;
select is((select count(*)::int from public.my_join_request()), 0, 'takes it back');
select is(public.join_trainer(current_setting('t.once')), 'joined', 'a one-time link still joins at once');

-- ---------------------------------------------------------------- labels
select pg_temp.be('f1');
select public.label_clients(array[pg_temp.u('a1'), pg_temp.u('a2'), pg_temp.u('b1')], ' Online ', true);
select is((select count(*)::int from public.client_labels where label = 'Online'), 2, 'labels only my own clients');
select public.label_clients(array[pg_temp.u('a2')], 'Online', false);
select is((select count(*)::int from public.client_labels), 1, 'and takes them off');
select pg_temp.be('a1');
select is((select count(*)::int from public.client_labels), 0, 'a client never sees their labels');
select throws_ok(format('select public.label_clients(array[%L]::uuid[], %L, true)', pg_temp.u('a1'), 'x'), '42501', null, 'nor sets them');

-- ---------------------------------------------------------------- message to many
select pg_temp.be('f1');
select is(public.message_clients(array[pg_temp.u('a1'), pg_temp.u('a2'), pg_temp.u('b1')], ' Hi '), 2, 'reaches my own clients only');
select throws_ok(format('select public.message_clients(array[%L]::uuid[], %L)', pg_temp.u('a1'), '  '), '22023', null, 'not empty');
reset role;
insert into public.messages (sender, recipient, body, bulk) select pg_temp.u('f1'), pg_temp.u('a1'), 'x', true from generate_series(1, 40);
set local role authenticated;
select lives_ok(format('select public.send_chat_message_v3(%L, %L)', pg_temp.u('a1'), 'hello'), 'chatting still works after a message to many');
select pg_temp.be('a1');
select is((select unread from public.chat_threads()), 42, 'and everything is in the chat');
select throws_ok(format('select public.message_clients(array[%L]::uuid[], %L)', pg_temp.u('a2'), 'x'), '42501', null, 'clients cannot message many');

-- ---------------------------------------------------------------- sign-up limits
reset role;
insert into auth.users (id, email, created_at) select gen_random_uuid(), 'x' || g || '@users.workout-tracker.invalid', now() from generate_series(1, 60) g;
set local role authenticated;
select pg_temp.be('f2');
select lives_ok($$ select public.trainer_create_client('newbie', 'pw') $$, 'others signing up does not block a trainer');
set local role anon;
select lives_ok($$ select public.sign_up_with_username('walkin', 'pw') $$, 'nor new sign-ups');
reset role;
insert into auth.users (id, email, created_at) select gen_random_uuid(), 'y' || g || '@users.workout-tracker.invalid', now() from generate_series(1, 240) g;
set local role anon;
select throws_ok($$ select public.sign_up_with_username('walkin2', 'pw') $$, '53400', null, 'there is still a limit');
reset role;

select * from finish();
rollback;
