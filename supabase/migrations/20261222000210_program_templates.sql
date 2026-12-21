-- Program templates (TRN-4), 2026-12-22.
-- A trainer saves a split (a client's or their own) as a template: a jsonb snapshot of the split,
-- its days and planned exercises (targets and cues). Assigning copies the snapshot into a client's
-- account as a new training split; later edits to that copy never touch the template.
--
-- Snapshot shape (version 1), built in src/lib/templates.ts:
-- { "version": 1, "split_name": text,
--   "days": [ { "name": text,
--               "exercises": [ { "exercise_id": uuid, "exercise_name": text, "target_sets": int,
--                                "min_reps": int, "max_reps": int, "progression_mode": text,
--                                "increment_kg": number, "rest_seconds": int, "coach_cue": text|null } ] } ] }

create table if not exists public.program_templates (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  data jsonb not null check (jsonb_typeof(data) = 'object' and jsonb_typeof(data -> 'days') = 'array' and pg_column_size(data) <= 262144),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists program_templates_trainer_idx on public.program_templates (trainer_id, updated_at desc);
drop trigger if exists program_templates_updated_at on public.program_templates;
create trigger program_templates_updated_at before update on public.program_templates
  for each row execute function public.set_updated_at();
alter table public.program_templates enable row level security;

-- Templates are the trainer's own; clients never read them (they get a copy as a split).
create policy "program_templates: trainer reads own" on public.program_templates for select to authenticated
  using (trainer_id = (select auth.uid()));
create policy "program_templates: trainer inserts own" on public.program_templates for insert to authenticated
  with check (trainer_id = (select auth.uid()) and (select public.is_trainer_account()));
create policy "program_templates: trainer updates own" on public.program_templates for update to authenticated
  using (trainer_id = (select auth.uid()))
  with check (trainer_id = (select auth.uid()) and (select public.is_trainer_account()));
create policy "program_templates: trainer deletes own" on public.program_templates for delete to authenticated
  using (trainer_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Copy a template into a linked client's account as a new split. Returns the new split id.
-- Exercises: built-in or the client's own are used as is. A custom exercise of the trainer or of
-- another of their clients is copied into the client's library (or matched by name if the client
-- already has one). Anything else is skipped. Targets are clamped to the table's limits.
-- ---------------------------------------------------------------------------
create or replace function public.assign_template(p_template uuid, p_client uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_trainer uuid := auth.uid();
  v_tpl public.program_templates;
  v_split uuid;
  v_day uuid;
  v_day_json jsonb;
  v_day_no int;
  v_x jsonb;
  v_x_no int;
  v_ex public.exercises;
  v_ex_id uuid;
  v_min int;
  v_max int;
  v_mode text;
  v_inc numeric;
  v_cue text;
begin
  if v_trainer is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = v_trainer and is_trainer) then
    raise exception 'Only trainer accounts can assign templates.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.trainer_clients where trainer_id = v_trainer and client_id = p_client) then
    raise exception 'Not your client.' using errcode = '42501';
  end if;
  select * into v_tpl from public.program_templates where id = p_template and trainer_id = v_trainer;
  if not found then
    raise exception 'Template not found.' using errcode = 'P0002';
  end if;

  insert into public.training_splits (user_id, name, sort_order)
  values (
    p_client,
    left(coalesce(nullif(trim(v_tpl.data ->> 'split_name'), ''), v_tpl.name), 80),
    coalesce((select max(sort_order) + 1 from public.training_splits where user_id = p_client), 0)
  )
  returning id into v_split;

  for v_day_json, v_day_no in
    select d, n from jsonb_array_elements(v_tpl.data -> 'days') with ordinality as t(d, n) where n <= 14
  loop
    insert into public.workout_days (split_id, user_id, name, sort_order)
    values (v_split, p_client, left(coalesce(nullif(trim(v_day_json ->> 'name'), ''), 'Day ' || v_day_no), 80), v_day_no - 1)
    returning id into v_day;

    if jsonb_typeof(v_day_json -> 'exercises') <> 'array' then
      continue;
    end if;
    for v_x, v_x_no in
      select e, n from jsonb_array_elements(v_day_json -> 'exercises') with ordinality as t(e, n) where n <= 40
    loop
      if coalesce(v_x ->> 'exercise_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        continue;
      end if;
      select * into v_ex from public.exercises where id = (v_x ->> 'exercise_id')::uuid;
      if not found then
        continue;
      end if;
      if v_ex.user_id is null or v_ex.user_id = p_client then
        v_ex_id := v_ex.id;
      elsif v_ex.user_id = v_trainer or v_ex.user_id in (select client_id from public.trainer_clients where trainer_id = v_trainer) then
        select id into v_ex_id from public.exercises
          where user_id = p_client and archived_at is null and lower(name) = lower(v_ex.name)
          order by created_at limit 1;
        if v_ex_id is null then
          insert into public.exercises (
            user_id, name, muscle_groups, equipment, movement_type, is_custom, is_bodyweight, reps_only,
            cardio_metrics, instructions, default_rest_seconds, default_increment_kg, video_url
          ) values (
            p_client, v_ex.name, v_ex.muscle_groups, v_ex.equipment, v_ex.movement_type, true, v_ex.is_bodyweight, v_ex.reps_only,
            v_ex.cardio_metrics, v_ex.instructions, v_ex.default_rest_seconds, v_ex.default_increment_kg, v_ex.video_url
          ) returning id into v_ex_id;
        end if;
      else
        continue;
      end if;

      v_min := least(greatest(coalesce((v_x ->> 'min_reps')::numeric::int, 8), 1), 100);
      v_max := least(greatest(coalesce((v_x ->> 'max_reps')::numeric::int, v_min), v_min), 100);
      v_mode := coalesce(v_x ->> 'progression_mode', 'double');
      if v_mode not in ('double', 'fixed', 'manual') then
        v_mode := 'double';
      end if;
      v_inc := coalesce((v_x ->> 'increment_kg')::numeric, 2.5);
      if v_inc <= 0 or v_inc > 50 then
        v_inc := 2.5;
      end if;
      v_cue := nullif(left(trim(coalesce(v_x ->> 'coach_cue', '')), 280), '');

      insert into public.planned_exercises (
        workout_day_id, user_id, exercise_id, sort_order, target_sets, min_reps, max_reps,
        progression_mode, increment_kg, rest_seconds, coach_cue
      ) values (
        v_day, p_client, v_ex_id, v_x_no - 1,
        least(greatest(coalesce((v_x ->> 'target_sets')::numeric::int, 3), 1), 20),
        v_min, v_max, v_mode, v_inc,
        least(greatest(coalesce((v_x ->> 'rest_seconds')::numeric::int, 120), 0), 1800),
        v_cue
      );
      v_ex_id := null;
    end loop;
  end loop;
  return v_split;
end $$;
revoke all on function public.assign_template(uuid, uuid) from public, anon;
grant execute on function public.assign_template(uuid, uuid) to authenticated;
