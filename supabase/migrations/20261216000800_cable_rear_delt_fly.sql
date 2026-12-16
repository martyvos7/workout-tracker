-- martyn: add Cable Rear Delt Fly.
insert into public.exercises (user_id, name, muscle_groups, equipment, movement_type, is_custom, is_bodyweight, reps_only, default_increment_kg)
select null, 'Cable Rear Delt Fly', '{"shoulders","upper back"}', 'cable', 'isolation', false, false, false, 1.25
where not exists (select 1 from public.exercises where user_id is null and name = 'Cable Rear Delt Fly');
