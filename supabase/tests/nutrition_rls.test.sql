-- Nutrition RLS: clients only see their own targets/logs/plans; trainers only their linked clients';
-- a client with a trainer cannot change their own targets; shared food cache only via cache_off_food.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

-- T = trainer, A = T's client, B = another user (no trainer), U = unlinked trainer.
insert into auth.users (id, email, aud, role, instance_id) values
  ('00000000-0000-0000-0000-0000000000f1', 'nt@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000f2', 'na@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000f3', 'nb@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000f4', 'nu@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
update public.profiles set is_trainer = true where id in ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f4');
insert into public.trainer_clients (trainer_id, client_id) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2');

-- Seed as superuser.
insert into public.foods (id, owner_id, source, name, kcal, protein_g, carbs_g, fat_g) values
  ('a0000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f1', 'custom', 'T oats', 380, 13, 60, 7),
  ('a0000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f2', 'custom', 'A shake', 100, 20, 3, 1),
  ('a0000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000f3', 'custom', 'B secret', 200, 10, 10, 10);
insert into public.foods (id, owner_id, source, barcode, name, kcal, protein_g, carbs_g, fat_g) values
  ('a0000000-0000-0000-0000-0000000000ff', null, 'off', '1234567890123', 'Shared yogurt', 60, 10, 4, 0.2);
insert into public.nutrition_targets (user_id, kcal, protein_g, carbs_g, fat_g) values
  ('00000000-0000-0000-0000-0000000000f2', 2500, 180, 250, 80),
  ('00000000-0000-0000-0000-0000000000f3', 2000, 150, 200, 70);
insert into public.food_logs (id, user_id, day, name, grams, kcal) values
  ('b0000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f2', '2026-12-21', 'A eggs', 100, 150),
  ('b0000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000f3', '2026-12-21', 'B pizza', 300, 800);
insert into public.meal_plans (id, client_id, trainer_id, name, active) values
  ('c0000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f1', 'Cut', true);
insert into public.meal_slots (id, meal_plan_id, name) values ('d0000000-0000-0000-0000-0000000000f2', 'c0000000-0000-0000-0000-0000000000f2', 'Breakfast');
insert into public.meal_options (id, slot_id, name) values ('e0000000-0000-0000-0000-0000000000f2', 'd0000000-0000-0000-0000-0000000000f2', 'Option 1');
insert into public.meal_items (option_id, food_id, grams) values ('e0000000-0000-0000-0000-0000000000f2', 'a0000000-0000-0000-0000-0000000000f1', 80);

-- ---------------- Client A ----------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
select is((select count(*)::int from public.nutrition_targets), 1, 'A reads only own targets');
select is((select count(*)::int from public.food_logs), 1, 'A reads only own logs');
select is((select count(*)::int from public.meal_plans), 1, 'A reads own meal plan');
select is((select count(*)::int from public.meal_items), 1, 'A reads own meal items');
select is((select count(*)::int from public.foods where owner_id is not null), 2, 'A reads own + trainer custom foods, not B''s');
select is((select count(*)::int from public.foods where id = 'a0000000-0000-0000-0000-0000000000f3'), 0, 'A cannot read B custom food');
select ok((select count(*) from public.foods where owner_id is null) = 1, 'A reads shared foods');
update public.nutrition_targets set kcal = 9999 where user_id = '00000000-0000-0000-0000-0000000000f2';
select throws_ok($$ insert into public.nutrition_targets (user_id, kcal) values ('00000000-0000-0000-0000-0000000000f3', 1) $$, '42501', null, 'A cannot write B targets');
select lives_ok($$ insert into public.food_logs (user_id, day, name, grams, kcal) values ('00000000-0000-0000-0000-0000000000f2', '2026-12-21', 'A rice', 200, 260) $$, 'A logs own food');
select throws_ok($$ insert into public.food_logs (user_id, day, name) values ('00000000-0000-0000-0000-0000000000f3', '2026-12-21', 'x') $$, '42501', null, 'A cannot log as B');
update public.food_logs set kcal = 0 where id = 'b0000000-0000-0000-0000-0000000000f3';
delete from public.food_logs where id = 'b0000000-0000-0000-0000-0000000000f3';
update public.meal_plans set name = 'hacked' where id = 'c0000000-0000-0000-0000-0000000000f2';
select throws_ok($$ insert into public.meal_slots (meal_plan_id, name) values ('c0000000-0000-0000-0000-0000000000f2', 'x') $$, '42501', null, 'Client cannot edit own meal plan');
select throws_ok($$ insert into public.foods (owner_id, source, barcode, name, kcal, protein_g, carbs_g, fat_g) values (null, 'off', '999999', 'fake', 1, 1, 1, 1) $$, '42501', null, 'A cannot write the shared cache directly');
select throws_ok($$ insert into public.foods (owner_id, source, name, kcal, protein_g, carbs_g, fat_g) values ('00000000-0000-0000-0000-0000000000f3', 'custom', 'x', 1, 1, 1, 1) $$, '42501', null, 'A cannot create a food as B');
select lives_ok($$ insert into public.foods (owner_id, source, name, kcal, protein_g, carbs_g, fat_g) values ('00000000-0000-0000-0000-0000000000f2', 'custom', 'A bar', 400, 30, 40, 12) $$, 'A creates own custom food');
update public.foods set name = 'hacked' where id in ('a0000000-0000-0000-0000-0000000000ff', 'a0000000-0000-0000-0000-0000000000f1');
select ok(public.cache_off_food('1234567890123', 'Overwrite', null, 999, 1, 1, 1) = 'a0000000-0000-0000-0000-0000000000ff', 'cache_off_food returns the existing row for a barcode');
select ok(public.cache_off_food('5000000000001', 'New bar', 'Brand', 450, 20, 50, 18, 40) is not null, 'cache_off_food caches a new product');
select throws_ok($$ select public.cache_off_food('abc', 'x', null, 1, 1, 1, 1) $$, '22023', null, 'cache_off_food rejects a bad barcode');
select throws_ok($$ select public.cache_off_food('5000000000002', 'x', null, 100, 80, 80, 1) $$, '22023', null, 'cache_off_food rejects impossible macros');

-- ---------------- B (no trainer) ----------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f3","role":"authenticated"}', true);
select lives_ok($$ update public.nutrition_targets set kcal = 2100 where user_id = '00000000-0000-0000-0000-0000000000f3' $$, 'Self-coached B updates own targets');
select is((select kcal from public.nutrition_targets), 2100, 'B sees own updated targets only');
select is((select count(*)::int from public.meal_plans), 0, 'B cannot read A meal plan');
select is((select count(*)::int from public.meal_options), 0, 'B cannot read A meal options');
select is((select count(*)::int from public.food_logs), 1, 'B reads only own logs');
select is((select count(*)::int from public.foods where owner_id is not null), 1, 'B reads only own custom food');

-- ---------------- Trainer T ----------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
select is((select count(*)::int from public.food_logs), 2, 'T reads client A logs (not B)');
select is((select count(*)::int from public.nutrition_targets), 1, 'T reads client A targets only');
select lives_ok($$ update public.nutrition_targets set kcal = 2300 where user_id = '00000000-0000-0000-0000-0000000000f2' $$, 'T updates client targets');
update public.food_logs set kcal = 1 where user_id = '00000000-0000-0000-0000-0000000000f2';
select lives_ok($$ insert into public.meal_slots (id, meal_plan_id, name, position) values ('d0000000-0000-0000-0000-0000000000a2', 'c0000000-0000-0000-0000-0000000000f2', 'Lunch', 1) $$, 'T adds a meal to client plan');
select lives_ok($$ insert into public.meal_options (id, slot_id, name) values ('e0000000-0000-0000-0000-0000000000a2', 'd0000000-0000-0000-0000-0000000000a2', 'Option 1') $$, 'T adds an option');
select lives_ok($$ insert into public.meal_items (option_id, food_id, grams) values ('e0000000-0000-0000-0000-0000000000a2', 'a0000000-0000-0000-0000-0000000000f2', 300) $$, 'T adds client''s own food to the plan');
select throws_ok($$ insert into public.meal_items (option_id, food_id, grams) values ('e0000000-0000-0000-0000-0000000000a2', 'a0000000-0000-0000-0000-0000000000f3', 100) $$, '42501', null, 'T cannot add a stranger''s food to the plan');
select throws_ok($$ insert into public.meal_plans (client_id, trainer_id, name) values ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000f1', 'x') $$, '42501', null, 'T cannot make a plan for a non-client');
select throws_ok($$ insert into public.nutrition_targets (user_id, kcal) values ('00000000-0000-0000-0000-0000000000f3', 1) $$, '42501', null, 'T cannot set targets for a non-client');

-- ---------------- Unlinked trainer U ----------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f4","role":"authenticated"}', true);
select is((select count(*)::int from public.food_logs) + (select count(*)::int from public.nutrition_targets) + (select count(*)::int from public.meal_plans)
  + (select count(*)::int from public.meal_slots) + (select count(*)::int from public.meal_items) + (select count(*)::int from public.foods where owner_id is not null), 0, 'Unlinked trainer reads nothing');

-- ---------------- Verify as superuser ----------------
reset role;
select is((select kcal from public.nutrition_targets where user_id = '00000000-0000-0000-0000-0000000000f2'), 2300, 'Client with a trainer could not change own targets; trainer could');
select is((select kcal from public.food_logs where id = 'b0000000-0000-0000-0000-0000000000f3')::int, 800, 'B log unchanged and not deleted');
select is((select count(*)::int from public.food_logs where user_id = '00000000-0000-0000-0000-0000000000f2' and kcal = 1), 0, 'Trainer cannot edit client logs');
select is((select name from public.meal_plans where id = 'c0000000-0000-0000-0000-0000000000f2'), 'Cut', 'Client cannot rename plan');
select is((select count(*)::int from public.foods where name = 'hacked'), 0, 'Shared and trainer foods unchanged');
select is((select updated_by from public.nutrition_targets where user_id = '00000000-0000-0000-0000-0000000000f2'), '00000000-0000-0000-0000-0000000000f1'::uuid, 'updated_by stamps the trainer');

select ok(not has_function_privilege('anon', 'public.cache_off_food(text,text,text,numeric,numeric,numeric,numeric,numeric)', 'execute'), 'anon cannot call cache_off_food');
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.nutrition_targets'::regclass, 'public.food_logs'::regclass, 'public.foods'::regclass,
  'public.meal_plans'::regclass, 'public.meal_slots'::regclass, 'public.meal_options'::regclass, 'public.meal_items'::regclass)), 'RLS is on for every nutrition table');

select * from finish();
rollback;
