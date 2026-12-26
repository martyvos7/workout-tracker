-- One split can be the main one: Today follows it. Workout days can be planned on weekdays (1 = Monday … 7 = Sunday).
alter table public.training_splits
  add column is_main boolean not null default false;
alter table public.workout_days
  add column weekdays smallint[] not null default '{}'
  check (weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and array_position(weekdays, null) is null);

create unique index training_splits_one_main on public.training_splits (user_id) where is_main;

-- Picking a new main split takes it away from the old one, in the same step. Runs with the caller's
-- own rights, so row level security still decides whose splits can change.
create function public.only_one_main_split() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.training_splits set is_main = false
    where user_id = new.user_id and id <> new.id and is_main;
  return new;
end $$;
create trigger training_splits_one_main before insert or update of is_main on public.training_splits
  for each row when (new.is_main) execute function public.only_one_main_split();
-- Only the trigger runs this, never the API.
revoke all on function public.only_one_main_split() from public, anon, authenticated;
