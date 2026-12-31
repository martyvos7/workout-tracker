-- Chat photos: only a trainer and their client can send and see them, and a view-once photo opens one time.
-- A is T's client, B has no trainer. Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c3', 't@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
insert into public.trainer_clients (trainer_id, client_id) values ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1');

set local role authenticated;

-- ---------------------------------------------------------------- A sends T a normal photo
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('chat-photos', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/11111111-1111-4111-8111-111111111111.jpg') $$, 'A uploads for T');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('chat-photos', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000b2/11111111-1111-4111-8111-111111111111.jpg') $$, '42501', null, 'A cannot upload for B');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is((select count(*)::int from storage.objects where bucket_id = 'chat-photos'), 0, 'T cannot see it before it is sent');
select throws_ok($$ select public.send_photo_message('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/11111111-1111-4111-8111-111111111111.jpg', 4, 3) $$, '22023', null, 'T cannot send A''s photo');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$ select public.send_photo_message('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/22222222-2222-4222-8222-222222222222.jpg', 4, 3) $$, '22023', null, 'a photo must be uploaded first');
select lives_ok($$ select public.send_photo_message('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/11111111-1111-4111-8111-111111111111.jpg', 4, 3, ' ') $$, 'A sends it');
select lives_ok($$ select public.send_photo_message('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000000c3/11111111-1111-4111-8111-111111111111.jpg', 4, 3) $$, 'sending again is accepted');
select is((select count(*)::int from public.get_chat_v6('00000000-0000-0000-0000-0000000000c3')), 1, 'but posts only one message');
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.objects where bucket_id = 'chat-photos';
select is((select count(*)::int from storage.objects where bucket_id = 'chat-photos'), 1, 'a sent photo cannot be deleted');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is((select last_body from public.chat_threads()), 'Photo', 'T''s inbox says so');
select is((select count(*)::int from storage.objects where bucket_id = 'chat-photos'), 1, 'T can see it');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is((select count(*)::int from storage.objects where bucket_id = 'chat-photos'), 0, 'B cannot');

-- ---------------------------------------------------------------- A sends T a view-once photo ('/9j/' is how a JPEG starts)
select throws_ok($$ select public.send_once_photo('00000000-0000-0000-0000-0000000000c3', '33333333-3333-4333-8333-333333333333', '/9j/4AAQ', 4, 3) $$, '42501', null, 'B cannot send one');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$ select public.send_once_photo('00000000-0000-0000-0000-0000000000c3', '33333333-3333-4333-8333-333333333333', 'aGVsbG8=', 4, 3) $$, '22023', null, 'it must be a JPEG');
select lives_ok($$ select public.send_once_photo('00000000-0000-0000-0000-0000000000c3', '33333333-3333-4333-8333-333333333333', '/9j/4AAQ', 4, 3, 'look') $$, 'A sends one');
select lives_ok($$ select public.send_once_photo('00000000-0000-0000-0000-0000000000c3', '33333333-3333-4333-8333-333333333333', '/9j/4AAQ', 4, 3, 'look') $$, 'sending again is accepted');
select is((select count(*)::int from public.get_chat_v6('00000000-0000-0000-0000-0000000000c3')), 2, 'but posts it once');
select throws_ok($$ select * from public.chat_once_photos $$, '42501', null, 'nobody reads the pictures directly');
select throws_ok($$ select public.open_once_photo('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444') $$, '42501', null, 'A cannot open their own');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select throws_ok($$ select public.open_once_photo('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444') $$, '42501', null, 'B cannot open it');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is((select photo_opened from public.get_chat_v6('00000000-0000-0000-0000-0000000000a1') where photo_once), false, 'T sees it is unopened');
select is(public.open_once_photo('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'), '/9j/4AAQ', 'T opens it');
select is(public.open_once_photo('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'), '/9j/4AAQ', 'the same viewing can retry');
select throws_ok($$ select public.open_once_photo('33333333-3333-4333-8333-333333333333', '55555555-5555-4555-8555-555555555555') $$, '22023', null, 'a second viewing is refused');
select lives_ok($$ select public.close_once_photo('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444') $$, 'T''s phone has it');
select throws_ok($$ select public.open_once_photo('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444') $$, '22023', null, 'now it is gone for that viewing too');
select is((select photo_opened from public.get_chat_v6('00000000-0000-0000-0000-0000000000a1') where photo_once), true, 'T sees it as opened');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select photo_opened from public.get_chat_v6('00000000-0000-0000-0000-0000000000c3') where photo_once), null, 'A is not told that T opened it');

-- ---------------------------------------------------------------- T sends A one, then the link ends
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select lives_ok($$ select public.send_once_photo('00000000-0000-0000-0000-0000000000a1', '66666666-6666-4666-8666-666666666666', '/9j/4AAQ', 4, 3) $$, 'T sends A one');
reset role;
select is((select count(*)::int from public.chat_once_photos), 1, 'the opened picture is deleted, the unopened one waits');
delete from public.trainer_clients where client_id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'chat-photos'), 0, 'T no longer sees A''s photo');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$ select public.open_once_photo('66666666-6666-4666-8666-666666666666', '44444444-4444-4444-8444-444444444444') $$, '42501', null, 'A can no longer open T''s');

select * from finish();
rollback;
