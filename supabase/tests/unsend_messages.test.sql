-- Only a trainer can unsend, and only their own messages. A is T's client.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c3', 't@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
insert into public.trainer_clients (trainer_id, client_id) values ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1');
insert into public.messages (id, sender, recipient, body) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1', 'from trainer'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c3', 'from client'),
  ('10000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1', 'stays');
insert into storage.objects (bucket_id, name) values ('chat-voice', '00000000-0000-0000-0000-0000000000c3/00000000-0000-0000-0000-0000000000a1/11111111-1111-4111-8111-111111111111.mp4');
insert into public.messages (id, sender, recipient, voice_path, voice_seconds) values
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c3/00000000-0000-0000-0000-0000000000a1/11111111-1111-4111-8111-111111111111.mp4', 5);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select unread from public.chat_threads()), 3, 'A has three unread');
select throws_ok($$ select public.unsend_message('10000000-0000-4000-8000-000000000002') $$, '42501', null, 'a client cannot unsend their own');
select throws_ok($$ select public.unsend_message('10000000-0000-4000-8000-000000000001') $$, '42501', null, 'nor the trainer''s');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select throws_ok($$ select public.unsend_message('10000000-0000-4000-8000-000000000001') $$, '42501', null, 'a stranger cannot unsend');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select throws_ok($$ select public.unsend_message('10000000-0000-4000-8000-000000000002') $$, '42501', null, 'T cannot remove the client''s message');
select is(public.unsend_message('10000000-0000-4000-8000-000000000001'), null::text, 'T unsends a text');
select throws_ok($$ select public.unsend_message('10000000-0000-4000-8000-000000000001') $$, '42501', null, 'only once');
select is(public.unsend_message('10000000-0000-4000-8000-000000000003'), '00000000-0000-0000-0000-0000000000c3/00000000-0000-0000-0000-0000000000a1/11111111-1111-4111-8111-111111111111.mp4'::text, 'T unsends a voice message and learns its file');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select count(*)::int from public.get_chat_v5('00000000-0000-0000-0000-0000000000c3')), 2, 'both are gone for A');
select is((select unread from public.chat_threads()), 1, 'and no longer count as unread');
select is((select count(*)::int from storage.objects where bucket_id = 'chat-voice'), 0, 'A can no longer open the recording');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
-- Hosted storage refuses direct deletes unless told otherwise; the policy is what's tested here.
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.objects where bucket_id = 'chat-voice';
select is((select count(*)::int from storage.objects where bucket_id = 'chat-voice'), 0, 'T can delete the file');

reset role;
delete from public.trainer_clients where client_id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
select throws_ok($$ select public.unsend_message('10000000-0000-4000-8000-000000000004') $$, '42501', null, 'not after the link ends');
reset role;
select is((select count(*)::int from public.messages), 2, 'nothing else was removed');

select * from finish();
rollback;
