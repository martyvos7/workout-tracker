-- Invite links (client_invites, invite_info, accept_invite) and intake/consents RLS.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(51);

-- T = trainer, T2 = another trainer, A = new client (joins by link), B = someone else, C = has trainer T2.
insert into auth.users (id, email, aud, role, instance_id, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000000f1', 't@users.workout-tracker.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{"username":"coach_t"}'),
  ('00000000-0000-0000-0000-0000000000f2', 't2@users.workout-tracker.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{"username":"coach_t2"}'),
  ('00000000-0000-0000-0000-0000000000a1', 'a@users.workout-tracker.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{"username":"anna"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@users.workout-tracker.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{"username":"ben"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'c@users.workout-tracker.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{"username":"cleo"}');
update public.profiles set is_trainer = true
where id in ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2');
insert into public.trainer_clients (trainer_id, client_id) values ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000c3');

-- Known tokens, made as the database owner.
insert into public.client_invites (trainer_id, token, note, expires_at) values
  ('00000000-0000-0000-0000-0000000000f1', 'tok-valid-1', 'for anna', now() + interval '14 days'),
  ('00000000-0000-0000-0000-0000000000f1', 'tok-valid-2', null, now() + interval '14 days'),
  ('00000000-0000-0000-0000-0000000000f1', 'tok-expired', null, now() - interval '1 minute'),
  ('00000000-0000-0000-0000-0000000000f2', 'tok-t2', null, now() + interval '14 days');

-- B's intake + consents, seeded as the owner.
insert into public.intake_responses (user_id, answers) values ('00000000-0000-0000-0000-0000000000b2', '{"experience":"advanced"}');
insert into public.consents (user_id, kind, granted) values ('00000000-0000-0000-0000-0000000000b2', 'coaching', true);

-- ---------------------------------------------------------------- anon
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select trainer_username from public.invite_info('tok-valid-1')), 'coach_t', 'anon: invite_info shows the trainer');
select is((select valid from public.invite_info('tok-valid-1')), true, 'anon: valid token is valid');
select is((select valid from public.invite_info('tok-expired')), false, 'anon: expired token is not valid');
select is((select trainer_username from public.invite_info('tok-expired')), null::text, 'anon: expired token hides the trainer');
select is((select valid from public.invite_info('nope')), false, 'anon: unknown token is not valid');
select throws_ok($$ select * from public.client_invites $$, '42501', null, 'anon cannot read invites');
select throws_ok($$ select * from public.intake_responses $$, '42501', null, 'anon cannot read intake');
select throws_ok($$ select * from public.consents $$, '42501', null, 'anon cannot read consents');
select throws_ok($$ select * from public.accept_invite('tok-valid-1') $$, '42501', null, 'anon cannot call accept_invite');
select throws_ok($$ select * from public.create_invite('x') $$, '42501', null, 'anon cannot call create_invite');
reset role;

-- ---------------------------------------------------------------- trainer T
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
select ok((select char_length(token) = 24 from public.create_invite('  new one  ')), 'trainer can create an invite with a random token');
select is((select note from public.client_invites where token not like 'tok-%'), 'new one', 'note is trimmed');
select is((select count(*)::int from public.client_invites), 4, 'trainer sees only own invites');
select throws_ok($$ insert into public.client_invites (trainer_id) values ('00000000-0000-0000-0000-0000000000f1') $$, '42501', null, 'no direct insert');
select throws_ok($$ update public.client_invites set used_by = null $$, '42501', null, 'no direct update');
select throws_ok($$ select * from public.accept_invite('tok-valid-2') $$, '22023', 'This is your own invite link. Send it to your client.', 'trainer cannot accept own invite');
delete from public.client_invites where token = 'tok-t2';
reset role;
select is((select count(*)::int from public.client_invites where token = 'tok-t2'), 1, 'trainer cannot revoke another trainer''s invite');

-- ---------------------------------------------------------------- B (not a trainer)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select throws_ok($$ select * from public.create_invite(null) $$, '42501', null, 'non-trainer cannot create invites');
select is((select count(*)::int from public.client_invites), 0, 'client cannot read anyone''s invites');

-- ---------------------------------------------------------------- A joins
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$ select * from public.accept_invite('tok-expired') $$, '22023', 'This invite link has expired. Ask your trainer for a new one.', 'expired token rejected');
select throws_ok($$ select * from public.accept_invite('nope') $$, '22023', 'This invite link is not valid.', 'unknown token rejected');
select is((select trainer_username from public.accept_invite('tok-valid-1')), 'coach_t', 'A accepts a valid invite');
select is((select count(*)::int from public.trainer_clients where client_id = '00000000-0000-0000-0000-0000000000a1' and trainer_id = '00000000-0000-0000-0000-0000000000f1'), 1, 'A is now T''s client');
select throws_ok($$ select * from public.accept_invite('tok-valid-2') $$, '23505', 'You are already this trainer''s client.', 'A cannot accept a second link from the same trainer');
select throws_ok($$ select * from public.accept_invite('tok-t2') $$, '23505', 'You already have a trainer. Ask them to remove you first.', 'A cannot take a second trainer');

-- Token is single-use.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select throws_ok($$ select * from public.accept_invite('tok-valid-1') $$, '22023', 'This invite link has already been used.', 'used token cannot be reused');
select is((select valid from public.invite_info('tok-valid-1')), false, 'used token shows as not valid');

-- C already has trainer T2.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
select throws_ok($$ select * from public.accept_invite('tok-valid-2') $$, '23505', 'You already have a trainer. Ask them to remove you first.', 'client with a trainer cannot accept');

-- ---------------------------------------------------------------- intake + consents as A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select lives_ok($$ insert into public.intake_responses (user_id, answers) values ('00000000-0000-0000-0000-0000000000a1', '{"goals":["strength"]}') $$, 'A saves own intake');
select lives_ok($$ insert into public.consents (user_id, kind, granted) values ('00000000-0000-0000-0000-0000000000a1', 'coaching', true), ('00000000-0000-0000-0000-0000000000a1', 'marketing_photos', false) $$, 'A records own consents');
select lives_ok($$ insert into public.consents (kind, granted) values ('marketing_photos', true) $$, 'A changes a consent by adding a row');
select is((select count(*)::int from public.intake_responses), 1, 'A reads only own intake');
select is((select count(*)::int from public.consents), 3, 'A reads only own consents');
select is((select granted from public.consents where kind = 'marketing_photos' order by recorded_at desc, id desc limit 1), true, 'latest consent per kind wins');
select throws_ok($$ insert into public.intake_responses (user_id, answers) values ('00000000-0000-0000-0000-0000000000c3', '{}') $$, '42501', null, 'A cannot write intake for someone else');
select throws_ok($$ insert into public.consents (user_id, kind, granted) values ('00000000-0000-0000-0000-0000000000b2', 'coaching', false) $$, '42501', null, 'A cannot record consent for someone else');
select throws_ok($$ update public.consents set granted = false $$, '42501', null, 'consents cannot be edited');
select throws_ok($$ delete from public.consents $$, '42501', null, 'consents cannot be deleted');
select throws_ok($$ insert into public.consents (kind, granted) values ('whatever', true) $$, '23514', null, 'unknown consent kind rejected');
update public.intake_responses set answers = '{"hacked":true}' where user_id = '00000000-0000-0000-0000-0000000000b2';
delete from public.intake_responses where user_id = '00000000-0000-0000-0000-0000000000b2';
select lives_ok($$ update public.intake_responses set answers = '{"goals":["build_muscle"]}' $$, 'A edits own intake');

-- ---------------------------------------------------------------- trainers read
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
select is((select count(*)::int from public.intake_responses), 1, 'T reads only own client''s intake');
select is((select answers->'goals'->>0 from public.intake_responses where user_id = '00000000-0000-0000-0000-0000000000a1'), 'build_muscle', 'T sees A''s latest answers');
select is((select count(*)::int from public.consents), 3, 'T reads only own client''s consents');
update public.intake_responses set answers = '{}' where user_id = '00000000-0000-0000-0000-0000000000a1';
select throws_ok($$ insert into public.consents (user_id, kind, granted) values ('00000000-0000-0000-0000-0000000000a1', 'coaching', false) $$, '42501', null, 'T cannot record consent for a client');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
select is((select count(*)::int from public.intake_responses), 0, 'unlinked trainer reads no intake');
select is((select count(*)::int from public.consents), 0, 'unlinked trainer reads no consents');

-- ---------------------------------------------------------------- only the trainer ends a link
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is_empty($$ delete from public.trainer_clients where client_id = '00000000-0000-0000-0000-0000000000a1' returning client_id $$, 'A cannot remove their trainer');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
select is_empty($$ delete from public.trainer_clients where client_id = '00000000-0000-0000-0000-0000000000a1' returning client_id $$, 'another trainer cannot remove A');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
select isnt_empty($$ delete from public.trainer_clients where client_id = '00000000-0000-0000-0000-0000000000a1' returning client_id $$, 'T can remove A');

-- ---------------------------------------------------------------- owner checks
reset role;
select is((select answers from public.intake_responses where user_id = '00000000-0000-0000-0000-0000000000b2'), '{"experience":"advanced"}'::jsonb, 'B intake unchanged and not deleted');
select is((select answers->'goals'->>0 from public.intake_responses where user_id = '00000000-0000-0000-0000-0000000000a1'), 'build_muscle', 'trainer could not change A''s intake');

select * from finish();
rollback;
