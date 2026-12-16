-- martyn: add kickbacks (triceps and glute variants).
insert into public.exercises (user_id, name, muscle_groups, equipment, movement_type, is_custom, is_bodyweight, reps_only, default_increment_kg)
select null, v.name, v.muscles, v.equipment, 'isolation', false, false, false, v.inc
from (values
  ('Dumbbell Triceps Kickback', '{"triceps"}'::text[], 'dumbbell', 1.0),
  ('Cable Triceps Kickback', '{"triceps"}'::text[], 'cable', 1.25),
  ('Cable Glute Kickback', '{"glutes"}'::text[], 'cable', 1.25),
  ('Glute Kickback Machine', '{"glutes"}'::text[], 'machine', 2.5)
) as v(name, muscles, equipment, inc)
where not exists (select 1 from public.exercises e where e.user_id is null and e.name = v.name);
