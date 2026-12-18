-- Cardio is one entry per exercise now (martyn): no bouts/sets count in plans.
update public.planned_exercises pe set target_sets = 1
from public.exercises e
where e.id = pe.exercise_id and e.cardio_metrics is not null and pe.target_sets <> 1;
