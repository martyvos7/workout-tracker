-- Chat videos: only a trainer and their client can send and watch them, and a view-once video opens one time.
-- A is T's client, B has no trainer. Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000001a1', 'va@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000001b2', 'vb@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000001c3', 'vt@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
insert into public.trainer_clients (trainer_id, client_id) values ('00000000-0000-0000-0000-0000000001c3', '00000000-0000-0000-0000-0000000001a1');
-- n = a file from A to T, or T to A
create function pg_temp.f(p_from text, p_to text, n int, ext text) returns text language sql as $$
  select '00000000-0000-0000-0000-0000000001' || p_from || '/00000000-0000-0000-0000-0000000001' || p_to || '/' || repeat(n::text, 8) || '-1111-4111-8111-111111111111.' || ext $$;
create function pg_temp.as_user(p text) returns void language sql as $$
  select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000001' || p || '","role":"authenticated"}', true) $$;
create function pg_temp.up(p_bucket text, p_name text) returns void language sql as $$ insert into storage.objects (bucket_id, name) values (p_bucket, p_name) $$;
create function pg_temp.videos() returns int language sql as $$ select count(*)::int from storage.objects where bucket_id = 'chat-videos' $$;
create function pg_temp.id(p text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-0000000001' || p)::uuid $$;
set local role authenticated;
select set_config('storage.allow_delete_query', 'true', true);

-- ---------------------------------------------------------------- A sends T a normal video
select pg_temp.as_user('a1');
select lives_ok($$ select pg_temp.up('chat-videos', pg_temp.f('a1','c3',1,'mp4')), pg_temp.up('chat-photos', pg_temp.f('a1','c3',1,'jpg')) $$, 'A uploads for T');
select throws_ok($$ select pg_temp.up('chat-videos', pg_temp.f('a1','b2',1,'mp4')) $$, '42501', null, 'A cannot upload for B');
select pg_temp.as_user('c3');
select is(pg_temp.videos(), 0, 'T cannot watch it before it is sent');
select throws_ok($$ select public.send_once_video(pg_temp.id('a1'), pg_temp.f('a1','c3',1,'mp4'), 5, 4, 3) $$, '22023', null, 'T cannot send A''s video');
select pg_temp.as_user('a1');
select throws_ok($$ select public.send_video_message(pg_temp.id('c3'), pg_temp.f('a1','c3',1,'mp4'), 5, null, 4, 3) $$, '22023', null, 'a normal video needs its picture');
select throws_ok($$ select public.send_video_message(pg_temp.id('c3'), pg_temp.f('a1','c3',2,'mp4'), 5, pg_temp.f('a1','c3',1,'jpg'), 4, 3) $$, '22023', null, 'it must be uploaded first');
select lives_ok($$ select public.send_video_message(pg_temp.id('c3'), pg_temp.f('a1','c3',1,'mp4'), 5, pg_temp.f('a1','c3',1,'jpg'), 4, 3, 'depth?') $$, 'A sends it');
select lives_ok($$ select public.send_video_message(pg_temp.id('c3'), pg_temp.f('a1','c3',1,'mp4'), 5, pg_temp.f('a1','c3',1,'jpg'), 4, 3, 'depth?') $$, 'sending again is accepted');
select is((select count(*)::int from public.get_chat_v7(pg_temp.id('c3'))), 1, 'but posts it once');
delete from storage.objects where bucket_id = 'chat-videos';
select is(pg_temp.videos(), 1, 'a sent video cannot be deleted');
select pg_temp.as_user('c3');
select is(pg_temp.videos(), 1, 'T can watch it');
select is((select video_path from public.get_chat_v7(pg_temp.id('a1'))), pg_temp.f('a1','c3',1,'mp4'), 'and gets its path');
select pg_temp.as_user('b2');
select is(pg_temp.videos(), 0, 'B cannot');

-- ---------------------------------------------------------------- A sends T a view-once video
select pg_temp.as_user('a1');
select pg_temp.up('chat-videos', pg_temp.f('a1','c3',3,'mp4'));
select lives_ok($$ select public.send_once_video(pg_temp.id('c3'), pg_temp.f('a1','c3',3,'mp4'), 5, 4, 3) $$, 'A sends a view-once video');
select pg_temp.as_user('c3');
select is(pg_temp.videos(), 1, 'T cannot reach it before opening');
select is((select video_path from public.get_chat_v7(pg_temp.id('a1')) where photo_once), null, 'the chat does not say where it is');
select is((select video_seconds from public.get_chat_v7(pg_temp.id('a1')) where photo_once), 5, 'but does say it is a video');
-- Everything in this test has the same time; make the video the newest.
reset role;
update public.messages set created_at = now() - interval '1 minute' where not photo_once and sender = pg_temp.id('a1');
set local role authenticated;
select is((select last_body from public.chat_threads()), 'View-once video', 'and so does the inbox');
reset role;
create temp table once as select id from public.messages where photo_once and sender = pg_temp.id('a1');
grant select on once to authenticated;
set local role authenticated;
select pg_temp.as_user('b2');
select throws_ok($$ select public.open_once_video((select id from once), pg_temp.id('b2')) $$, '42501', null, 'B cannot open it');
select pg_temp.as_user('c3');
select throws_ok($$ select public.open_once_photo((select id from once), pg_temp.id('c3')) $$, '22023', null, 'an older copy of the app cannot use it up');
select is(public.open_once_video((select id from once), pg_temp.id('c3')), pg_temp.f('a1','c3',3,'mp4'), 'T opens it');
select is(public.open_once_video((select id from once), pg_temp.id('c3')), pg_temp.f('a1','c3',3,'mp4'), 'the same viewing can retry');
select throws_ok($$ select public.open_once_video((select id from once), pg_temp.id('a1')) $$, '22023', null, 'a second viewing is refused');
select is(pg_temp.videos(), 2, 'T can fetch it now');
select pg_temp.as_user('a1');
select is((select photo_opened from public.get_chat_v7(pg_temp.id('c3')) where photo_once), null, 'A is not told that T opened it');

-- ---------------------------------------------------------------- T's phone never deletes it: ten minutes later
reset role;
update public.messages set photo_opened_at = now() - interval '11 minutes' where photo_once;
set local role authenticated;
select pg_temp.as_user('c3');
select is(pg_temp.videos(), 1, 'T can no longer fetch it');
select throws_ok($$ select public.open_once_video((select id from once), pg_temp.id('c3')) $$, '22023', null, 'nor open it');
select pg_temp.as_user('a1');
select is((select count(*)::int from public.used_once_videos()), 0, 'A is not told yet');
reset role;
update public.messages set photo_opened_at = now() - interval '8 days' where photo_once;
set local role authenticated;
select is((select count(*)::int from public.used_once_videos()), 1, 'A''s phone cleans up a week later');

-- ---------------------------------------------------------------- the normal way: the recipient's phone deletes it
reset role;
update public.messages set photo_opened_at = now() where photo_once;
set local role authenticated;
select pg_temp.as_user('c3');
delete from storage.objects where bucket_id = 'chat-videos';
select is(pg_temp.videos(), 1, 'T''s phone deletes the opened one and only that');
reset role;
delete from public.trainer_clients where client_id = pg_temp.id('a1');
set local role authenticated;
select is(pg_temp.videos(), 0, 'after the link ends T sees no videos');

select * from finish();
rollback;
