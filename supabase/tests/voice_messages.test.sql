-- Voice messages: only a trainer and their client can send and hear them. A is T's client, B has no trainer.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c3', 't@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
insert into public.trainer_clients (trainer_id, client_id) values ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1');

set local role authenticated;

-- ---------------------------------------------------------------- A records for T
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('chat-voice', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/11111111-1111-4111-8111-111111111111.webm') $$, 'A uploads for T');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('chat-voice', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000b2/11111111-1111-4111-8111-111111111111.webm') $$, '42501', null, 'A cannot upload for B');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('chat-voice', '00000000-0000-0000-0000-0000000000c3/00000000-0000-0000-0000-0000000000a1/11111111-1111-4111-8111-111111111111.webm') $$, '42501', null, 'A cannot upload as T');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is((select count(*)::int from storage.objects where bucket_id = 'chat-voice'), 0, 'T cannot hear it before it is sent');
select throws_ok($$ select public.send_voice_message('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/11111111-1111-4111-8111-111111111111.webm', 5) $$, '22023', null, 'T cannot send A''s recording');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$ select public.send_voice_message('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/22222222-2222-4222-8222-222222222222.webm', 5) $$, '22023', null, 'a recording must be uploaded first');
select lives_ok($$ select public.send_voice_message('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/11111111-1111-4111-8111-111111111111.webm', 5) $$, 'A sends it');
select lives_ok($$ select public.send_voice_message('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/11111111-1111-4111-8111-111111111111.webm', 5) $$, 'sending again is accepted');
select is((select count(*)::int from public.get_chat_v5('00000000-0000-0000-0000-0000000000c3')), 1, 'but posts only one message');
-- Hosted storage refuses direct deletes unless told otherwise; the policy is what's tested here.
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.objects where bucket_id = 'chat-voice';
select is((select count(*)::int from storage.objects where bucket_id = 'chat-voice'), 1, 'a sent recording cannot be deleted');

-- ---------------------------------------------------------------- T listens
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is((select last_body from public.chat_threads()), 'Voice message', 'T''s inbox says so');
select is((select voice_seconds from public.get_chat_v5('00000000-0000-0000-0000-0000000000a1')), 5, 'T sees the length');
select is((select count(*)::int from storage.objects where bucket_id = 'chat-voice'), 1, 'T can hear it');
select lives_ok($$ select public.mark_chat_read('00000000-0000-0000-0000-0000000000a1') $$, 'T reads it');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select read_at from public.get_chat_v5('00000000-0000-0000-0000-0000000000c3')), null, 'A is not told that T read it');

-- ---------------------------------------------------------------- B is not linked
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is((select count(*)::int from storage.objects where bucket_id = 'chat-voice'), 0, 'B hears nothing');
select is((select count(*)::int from public.get_chat_v5('00000000-0000-0000-0000-0000000000c3')), 0, 'B sees nothing');
select throws_ok($$ select public.send_voice_message('00000000-0000-0000-0000-0000000000c3', 'x', 5) $$, '42501', null, 'B cannot send');

-- ---------------------------------------------------------------- the link ends
reset role;
delete from public.trainer_clients where client_id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is((select count(*)::int from storage.objects where bucket_id = 'chat-voice'), 0, 'T no longer hears it');

select * from finish();
rollback;
