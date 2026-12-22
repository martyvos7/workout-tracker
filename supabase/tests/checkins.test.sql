-- RLS tests for check-ins: forms, schedules, check-ins, feedback and voice notes.
-- Run with: npx supabase test db
-- T trains A; U trains B; X is a trainer with no clients.
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

insert into auth.users (id, email, aud, role, instance_id) values
  ('00000000-0000-0000-0000-0000000000a1', 'ca@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b2', 'cb@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c3', 'tt@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000d4', 'tu@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000e5', 'tx@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
update public.profiles set is_trainer = true where id in (
  '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000e5');
insert into public.trainer_clients (trainer_id, client_id) values
  ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000b2');

-- Seed U's form, B's schedule, B's check-in and U's feedback as superuser.
insert into public.checkin_forms (id, trainer_id, name, questions) values
  ('f0000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000d4', 'U form', '[{"id":"q1","type":"text","label":"How was it?","required":true}]');
insert into public.checkin_schedules (client_id, trainer_id, form_id, frequency, weekday) values
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000d4', 'f0000000-0000-0000-0000-0000000000d4', 'weekly', 1);
insert into public.checkins (id, client_id, trainer_id, form_id, due_on, answers) values
  ('c0000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000d4', 'f0000000-0000-0000-0000-0000000000d4', '2026-12-21', '[{"id":"q1","label":"How was it?","type":"text","value":"B secret"}]');
insert into public.checkin_feedback (id, checkin_id, author_id, body) values
  ('fb000000-0000-0000-0000-0000000000b2', 'c0000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000d4', 'For B only');
insert into storage.objects (bucket_id, name) values ('checkin-voice', '00000000-0000-0000-0000-0000000000b2/fb000000-0000-0000-0000-0000000000b2.webm');

set local role authenticated;

-- ===== Trainer T =====
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is((select count(*)::int from public.checkin_forms), 0, 'T cannot read U forms');
select is((select count(*)::int from public.checkins), 0, 'T cannot read B check-ins');
select is((select count(*)::int from public.checkin_feedback), 0, 'T cannot read feedback on B');
select is((select count(*)::int from public.checkin_schedules), 0, 'T cannot read B schedule');
select is((select count(*)::int from storage.objects where bucket_id = 'checkin-voice'), 0, 'T cannot read B voice notes');
select lives_ok($$ insert into public.checkin_forms (id, name, questions) values ('f0000000-0000-0000-0000-0000000000c3', 'T form', '[{"id":"q1","type":"scale","label":"Energy","required":true}]') $$, 'T creates a form');
select throws_ok($$ insert into public.checkin_schedules (client_id, trainer_id, form_id, frequency, weekday) values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000c3', 'f0000000-0000-0000-0000-0000000000c3', 'weekly', 1) $$, '42501', null, 'T cannot schedule another trainer''s client');
select throws_ok($$ insert into public.checkin_schedules (client_id, trainer_id, form_id, frequency, weekday) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c3', 'f0000000-0000-0000-0000-0000000000d4', 'weekly', 1) $$, '42501', null, 'T cannot assign another trainer''s form');
select lives_ok($$ insert into public.checkin_schedules (client_id, trainer_id, form_id, frequency, weekday) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c3', 'f0000000-0000-0000-0000-0000000000c3', 'weekly', 1) $$, 'T schedules own client A');
update public.checkin_schedules set window_hours = 1 where client_id = '00000000-0000-0000-0000-0000000000b2';
update public.checkins set status = 'reviewed' where id = 'c0000000-0000-0000-0000-0000000000b2';
select throws_ok($$ insert into public.checkin_feedback (checkin_id, body) values ('c0000000-0000-0000-0000-0000000000b2', 'hi') $$, '42501', null, 'T cannot write feedback on B');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('checkin-voice', '00000000-0000-0000-0000-0000000000b2/x.webm') $$, '42501', null, 'T cannot upload into B voice folder');
select throws_ok($$ insert into public.checkins (client_id, trainer_id, form_id, due_on) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c3', 'f0000000-0000-0000-0000-0000000000c3', '2026-12-21') $$, '42501', null, 'T cannot submit a check-in for A');

-- ===== Client A =====
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select count(*)::int from public.checkin_forms), 1, 'A reads only the assigned form');
select is((select count(*)::int from public.checkin_schedules), 1, 'A reads own schedule only');
select is((select count(*)::int from public.checkins), 0, 'A cannot read B check-ins');
select is((select count(*)::int from public.checkin_feedback), 0, 'A cannot read feedback on B');
select is((select count(*)::int from storage.objects where bucket_id = 'checkin-voice'), 0, 'A cannot read B voice notes');
select throws_ok($$ insert into public.checkin_forms (name) values ('client form') $$, '42501', null, 'A (not a trainer) cannot create forms');
update public.checkin_schedules set active = false;
select is((select active from public.checkin_schedules), true, 'A cannot change own schedule');
select throws_ok($$ insert into public.checkins (client_id, trainer_id, form_id, due_on) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000d4', 'f0000000-0000-0000-0000-0000000000c3', '2026-12-21') $$, '42501', null, 'A cannot address a check-in to another trainer');
select throws_ok($$ insert into public.checkins (client_id, trainer_id, form_id, due_on) values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000d4', 'f0000000-0000-0000-0000-0000000000d4', '2026-12-28') $$, '42501', null, 'A cannot submit as B');
select lives_ok($$ insert into public.checkins (id, client_id, trainer_id, form_id, due_on, answers) values ('c0000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c3', 'f0000000-0000-0000-0000-0000000000c3', '2026-12-21', '[{"id":"q1","label":"Energy","type":"scale","value":7}]') $$, 'A submits own check-in');
update public.checkins set answers = '[{"id":"q1","label":"Energy","type":"scale","value":8}]', due_on = '2020-01-01' where id = 'c0000000-0000-0000-0000-0000000000a1';
select is((select answers -> 0 ->> 'value' from public.checkins where id = 'c0000000-0000-0000-0000-0000000000a1'), '8', 'A edits answers before review');
select is((select due_on::text from public.checkins where id = 'c0000000-0000-0000-0000-0000000000a1'), '2026-12-21', 'A cannot move the due date');
update public.checkins set status = 'reviewed', reviewed_at = now() where id = 'c0000000-0000-0000-0000-0000000000a1';
select is((select status || ':' || (reviewed_at is null)::text from public.checkins where id = 'c0000000-0000-0000-0000-0000000000a1'), 'submitted:true', 'A cannot mark own check-in reviewed');
update public.checkins set answers = '[]' where id = 'c0000000-0000-0000-0000-0000000000b2';
select throws_ok($$ insert into public.checkin_feedback (checkin_id, body) values ('c0000000-0000-0000-0000-0000000000a1', 'self praise') $$, '42501', null, 'A cannot write feedback');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('checkin-voice', '00000000-0000-0000-0000-0000000000a1/x.webm') $$, '42501', null, 'A cannot upload voice notes');

-- ===== Trainer T reviews A =====
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select is((select count(*)::int from public.checkins), 1, 'T reads own client check-in');
update public.checkins set answers = '[]' where id = 'c0000000-0000-0000-0000-0000000000a1';
select is((select answers -> 0 ->> 'value' from public.checkins where id = 'c0000000-0000-0000-0000-0000000000a1'), '8', 'T cannot change answers');
select throws_ok($$ insert into public.checkin_feedback (checkin_id, body, voice_path) values ('c0000000-0000-0000-0000-0000000000a1', 'x', '00000000-0000-0000-0000-0000000000b2/x.webm') $$, '42501', null, 'T voice_path must be in the client folder named by feedback id');
select lives_ok($$ insert into public.checkin_feedback (id, checkin_id, body, voice_path) values ('fb000000-0000-0000-0000-0000000000a1', 'c0000000-0000-0000-0000-0000000000a1', 'Good week', '00000000-0000-0000-0000-0000000000a1/fb000000-0000-0000-0000-0000000000a1.webm') $$, 'T writes feedback with voice note');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('checkin-voice', '00000000-0000-0000-0000-0000000000a1/fb000000-0000-0000-0000-0000000000a1.webm') $$, 'T uploads voice note for A');
update public.checkins set status = 'reviewed' where id = 'c0000000-0000-0000-0000-0000000000a1';
select ok((select reviewed_at is not null and status = 'reviewed' from public.checkins where id = 'c0000000-0000-0000-0000-0000000000a1'), 'T marks reviewed (reviewed_at set)');

-- ===== Client A after review =====
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
update public.checkins set answers = '[]' where id = 'c0000000-0000-0000-0000-0000000000a1';
select is((select answers -> 0 ->> 'value' from public.checkins where id = 'c0000000-0000-0000-0000-0000000000a1'), '8', 'A cannot edit after review');
select is((select count(*)::int from public.checkin_feedback), 1, 'A reads feedback on own check-in');
select is((select count(*)::int from storage.objects where bucket_id = 'checkin-voice'), 1, 'A reads own voice note only');
delete from public.checkin_feedback;
select is((select count(*)::int from public.checkin_feedback), 1, 'A cannot delete feedback');

-- ===== Unlinked trainer X =====
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e5","role":"authenticated"}', true);
select is((select count(*)::int from public.checkins), 0, 'X reads no check-ins');
select is((select count(*)::int from public.checkin_feedback), 0, 'X reads no feedback');
select is((select count(*)::int from public.checkin_schedules), 0, 'X reads no schedules');
select is((select count(*)::int from storage.objects where bucket_id = 'checkin-voice'), 0, 'X reads no voice notes');

-- ===== Superuser: B's data untouched =====
reset role;
select is((select status || ':' || (answers -> 0 ->> 'value') from public.checkins where id = 'c0000000-0000-0000-0000-0000000000b2'), 'submitted:B secret', 'B check-in unchanged');
select is((select window_hours || ':' || active::text from public.checkin_schedules where client_id = '00000000-0000-0000-0000-0000000000b2'), '48:true', 'B schedule unchanged');

select * from finish();
rollback;
