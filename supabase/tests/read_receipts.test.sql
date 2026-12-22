-- Clients send read receipts, trainers don't. A is T's client, B has no trainer.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c3', 't@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
insert into public.trainer_clients (trainer_id, client_id) values ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1');

set local role authenticated;

-- ---------------------------------------------------------------- A writes, T reads
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select lives_ok($$ select public.send_chat_message_v3('00000000-0000-0000-0000-0000000000c3', 'from client') $$, 'A writes to T');
select is((select delivered_at from public.get_chat_v4('00000000-0000-0000-0000-0000000000c3')), null, 'not delivered yet');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is((select unread from public.chat_threads()), 1, 'T has one unread');
select is((select read_at from public.get_chat_v4('00000000-0000-0000-0000-0000000000a1')), null, 'T sees it as unread, so the app marks it read');
select lives_ok($$ select public.mark_chat_read('00000000-0000-0000-0000-0000000000a1') $$, 'T reads it');
select is((select unread from public.chat_threads()), 0, 'T''s unread count clears');
select isnt((select read_at from public.get_chat_v4('00000000-0000-0000-0000-0000000000a1')), null, 'T''s app knows it is read');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select read_at from public.get_chat_v4('00000000-0000-0000-0000-0000000000c3')), null, 'A is not told that T read it');
select isnt((select delivered_at from public.get_chat_v4('00000000-0000-0000-0000-0000000000c3')), null, 'A still sees Delivered');
select is((select read_at from public.get_chat_v3('00000000-0000-0000-0000-0000000000c3')), null, 'nor through v3');
select is((select read_at from public.get_chat_v2('00000000-0000-0000-0000-0000000000c3')), null, 'nor through v2');
select is((select read_at from public.get_chat('00000000-0000-0000-0000-0000000000c3')), null, 'nor through v1');
select throws_ok($$ select read_at from public.messages $$, '42501', null, 'nor from the table');

-- ---------------------------------------------------------------- T writes, A reads
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select lives_ok($$ select public.send_chat_message_v3('00000000-0000-0000-0000-0000000000a1', 'from trainer') $$, 'T writes to A');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select lives_ok($$ select public.mark_chat_read('00000000-0000-0000-0000-0000000000c3') $$, 'A reads it');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select isnt((select read_at from public.get_chat_v4('00000000-0000-0000-0000-0000000000a1') where mine), null, 'T sees that A read it');

-- ---------------------------------------------------------------- B is not linked
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is((select count(*)::int from public.get_chat_v4('00000000-0000-0000-0000-0000000000c3')), 0, 'B sees nothing');

select * from finish();
rollback;
