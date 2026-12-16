-- martyn: bodyweight lifts get two library entries, a bodyweight-only version (reps only,
-- progresses by reps) and a weighted version (logs added load).
alter table public.exercises add column if not exists reps_only boolean not null default false;

update public.exercises set name = name || ' (Bodyweight)', reps_only = true
where user_id is null and name in ('Pull-up', 'Chin-up', 'Dip', 'Push-up');

update public.exercises set reps_only = true
where user_id is null and name = 'Hanging Leg Raise';

insert into public.exercises (user_id, name, muscle_groups, equipment, movement_type, is_custom, is_bodyweight, reps_only, default_increment_kg)
select null, v.name, v.muscles, 'bodyweight', 'compound', false, true, false, v.inc
from (values
  ('Weighted Pull-up', '{"back","biceps"}'::text[], 2.5),
  ('Weighted Chin-up', '{"back","biceps"}'::text[], 2.5),
  ('Weighted Dip', '{"chest","triceps"}'::text[], 2.5),
  ('Weighted Push-up', '{"chest","triceps","shoulders"}'::text[], 2.5)
) as v(name, muscles, inc)
where not exists (select 1 from public.exercises e where e.user_id is null and e.name = v.name);
