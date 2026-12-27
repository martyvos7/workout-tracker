-- RLS tests for daily_metrics, progress_photos and the 'progress-photos' storage bucket.
-- A is T's client, B is someone else's client (trainer T2), U is a trainer with no clients.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(40);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c3', 't@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000d4', 't2@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000e5', 'u@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
insert into public.trainer_clients (trainer_id, client_id) values
  ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000b2');
update public.profiles set is_trainer = true where id in (select trainer_id from public.trainer_clients);

-- Seed (as superuser): one day + one photo + its object for A and for B.
insert into public.daily_metrics (user_id, day, weight_kg, steps, water_ml) values
  ('00000000-0000-0000-0000-0000000000a1', '2026-12-20', 80.4, 9000, 2000),
  ('00000000-0000-0000-0000-0000000000b2', '2026-12-20', 70.0, 5000, 1500);
insert into public.progress_photos (id, user_id, taken_on, pose, path) values
  ('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', '2026-12-20', 'front', '00000000-0000-0000-0000-0000000000a1/70000000-0000-0000-0000-0000000000a1.jpg'),
  ('70000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', '2026-12-20', 'front', '00000000-0000-0000-0000-0000000000b2/70000000-0000-0000-0000-0000000000b2.jpg');
insert into storage.objects (bucket_id, name) values
  ('progress-photos', '00000000-0000-0000-0000-0000000000a1/70000000-0000-0000-0000-0000000000a1.jpg'),
  ('progress-photos', '00000000-0000-0000-0000-0000000000b2/70000000-0000-0000-0000-0000000000b2.jpg');

select is((select public from storage.buckets where id = 'progress-photos'), false, 'progress-photos bucket is private');

-- ---------------------------------------------------------------- client A
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);

select is((select count(*)::int from public.daily_metrics), 1, 'A sees only own metrics');
select lives_ok($$ insert into public.daily_metrics (user_id, day, weight_kg) values ('00000000-0000-0000-0000-0000000000a1', '2026-12-21', 80.1) $$, 'A logs own day');
select lives_ok($$ insert into public.daily_metrics (user_id, day, steps) values ('00000000-0000-0000-0000-0000000000a1', '2026-12-21', 4000)
  on conflict (user_id, day) do update set steps = excluded.steps $$, 'A upserts own day');
select is((select steps from public.daily_metrics where day = '2026-12-21'), 4000, 'A upsert updated steps');
select is((select weight_kg from public.daily_metrics where day = '2026-12-21'), 80.10::numeric(5,2), 'A upsert kept weight');
select throws_ok($$ insert into public.daily_metrics (user_id, day, weight_kg) values ('00000000-0000-0000-0000-0000000000b2', '2026-12-21', 1) $$, '42501', null, 'A cannot log a day as B');
select throws_ok($$ insert into public.daily_metrics (user_id, day, steps) values ('00000000-0000-0000-0000-0000000000a1', '2026-12-22', -5) $$, '23514', null, 'Negative steps rejected');
update public.daily_metrics set weight_kg = 1 where user_id = '00000000-0000-0000-0000-0000000000b2';
delete from public.daily_metrics where user_id = '00000000-0000-0000-0000-0000000000b2';

select is((select count(*)::int from public.progress_photos), 1, 'A sees only own photos');
select lives_ok($$ insert into public.progress_photos (id, user_id, pose, path) values ('71000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'side', '00000000-0000-0000-0000-0000000000a1/71000000-0000-0000-0000-0000000000a1.jpg') $$, 'A adds own photo');
select throws_ok($$ insert into public.progress_photos (id, user_id, pose, path) values ('72000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'side', '00000000-0000-0000-0000-0000000000b2/70000000-0000-0000-0000-0000000000b2.jpg') $$, '23514', null, 'A cannot point a photo at B object');
select throws_ok($$ insert into public.progress_photos (id, user_id, pose, path) values ('73000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', 'side', '00000000-0000-0000-0000-0000000000b2/73000000-0000-0000-0000-0000000000b2.jpg') $$, '42501', null, 'A cannot add a photo as B');
select throws_ok($$ insert into public.progress_photos (id, user_id, pose, path) values ('74000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'selfie', '00000000-0000-0000-0000-0000000000a1/74000000-0000-0000-0000-0000000000a1.jpg') $$, '23514', null, 'Unknown pose rejected');
delete from public.progress_photos where user_id = '00000000-0000-0000-0000-0000000000b2';

select is((select count(*)::int from storage.objects where bucket_id = 'progress-photos'), 1, 'A sees only own objects');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('progress-photos', '00000000-0000-0000-0000-0000000000a1/71000000-0000-0000-0000-0000000000a1.jpg') $$, 'A uploads into own folder');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('progress-photos', '00000000-0000-0000-0000-0000000000b2/x.jpg') $$, '42501', null, 'A cannot upload into B folder');
delete from storage.objects where name like '00000000-0000-0000-0000-0000000000b2/%';
delete from storage.objects where name = '00000000-0000-0000-0000-0000000000a1/71000000-0000-0000-0000-0000000000a1.jpg';
select is((select count(*)::int from storage.objects where bucket_id = 'progress-photos'), 1, 'A deletes own object');
delete from public.progress_photos where id = '71000000-0000-0000-0000-0000000000a1';
select is((select count(*)::int from public.progress_photos), 1, 'A deletes own photo row');

-- ---------------------------------------------------------------- trainer T (A's trainer)
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);

select is((select count(*)::int from public.daily_metrics where user_id = '00000000-0000-0000-0000-0000000000a1'), 2, 'T reads client A metrics');
select is((select count(*)::int from public.daily_metrics where user_id <> '00000000-0000-0000-0000-0000000000a1'), 0, 'T reads no one else''s metrics');
update public.daily_metrics set weight_kg = 1 where user_id = '00000000-0000-0000-0000-0000000000a1';
delete from public.daily_metrics where user_id = '00000000-0000-0000-0000-0000000000a1';
select throws_ok($$ insert into public.daily_metrics (user_id, day, weight_kg) values ('00000000-0000-0000-0000-0000000000a1', '2026-12-01', 99) $$, '42501', null, 'T cannot log a day for A');
select is((select count(*)::int from public.progress_photos where user_id = '00000000-0000-0000-0000-0000000000a1'), 1, 'T reads client A photos');
select is((select count(*)::int from public.progress_photos where user_id <> '00000000-0000-0000-0000-0000000000a1'), 0, 'T reads no one else''s photos');
delete from public.progress_photos where user_id = '00000000-0000-0000-0000-0000000000a1';
select throws_ok($$ insert into public.progress_photos (id, user_id, pose, path) values ('75000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'front', '00000000-0000-0000-0000-0000000000a1/75000000-0000-0000-0000-0000000000a1.jpg') $$, '42501', null, 'T cannot add a photo for A');
select is((select count(*)::int from storage.objects where name like '00000000-0000-0000-0000-0000000000a1/%'), 1, 'T reads client A objects (signed URLs)');
select is((select count(*)::int from storage.objects where name like '00000000-0000-0000-0000-0000000000b2/%'), 0, 'T cannot read B objects');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('progress-photos', '00000000-0000-0000-0000-0000000000a1/y.jpg') $$, '42501', null, 'T cannot upload into A folder');
delete from storage.objects where name like '00000000-0000-0000-0000-0000000000a1/%';

-- ---------------------------------------------------------------- unlinked trainer U
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e5","role":"authenticated"}', true);
select is((select count(*)::int from public.daily_metrics), 0, 'Unlinked trainer reads no metrics');
select is((select count(*)::int from public.progress_photos), 0, 'Unlinked trainer reads no photos');
select is((select count(*)::int from storage.objects where bucket_id = 'progress-photos'), 0, 'Unlinked trainer reads no objects');

-- ---------------------------------------------------------------- anon
reset role;
set local role anon;
select set_config('request.jwt.claims', '', true);
select throws_ok($$ select count(*) from public.daily_metrics $$, '42501', null, 'anon cannot query metrics');
select throws_ok($$ select count(*) from public.progress_photos $$, '42501', null, 'anon cannot query photos');
select is((select count(*)::int from storage.objects where bucket_id = 'progress-photos'), 0, 'anon reads no objects');

-- ---------------------------------------------------------------- verify as superuser
reset role;
select is((select weight_kg from public.daily_metrics where user_id = '00000000-0000-0000-0000-0000000000b2'), 70.00::numeric(5,2), 'B metrics untouched by A');
select is((select weight_kg from public.daily_metrics where user_id = '00000000-0000-0000-0000-0000000000a1' and day = '2026-12-20'), 80.40::numeric(5,2), 'A metrics untouched by trainer');
select is((select count(*)::int from public.daily_metrics where user_id = '00000000-0000-0000-0000-0000000000a1'), 2, 'Trainer could not delete A metrics');
select is((select count(*)::int from public.progress_photos where user_id = '00000000-0000-0000-0000-0000000000b2'), 1, 'B photo untouched by A');
select is((select count(*)::int from public.progress_photos where user_id = '00000000-0000-0000-0000-0000000000a1'), 1, 'Trainer could not delete A photo');
select is((select count(*)::int from storage.objects where name like '00000000-0000-0000-0000-0000000000b2/%'), 1, 'B object untouched by A');
select is((select count(*)::int from storage.objects where name like '00000000-0000-0000-0000-0000000000a1/%'), 1, 'Trainer could not delete A object');

select * from finish();
rollback;
