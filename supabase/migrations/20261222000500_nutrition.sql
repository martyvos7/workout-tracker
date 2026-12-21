-- Nutrition (Phase 1): targets, food log, food database, meal plans.
-- - nutrition_targets: one row per user. A client sets their own only while they have no trainer;
--   a trainer sets them for their clients.
-- - food_logs: what a user ate, per day. The client owns them; their trainer can read them.
-- - foods: per-100 g values. owner_id null = shared cache of Open Food Facts products (written only
--   through cache_off_food); otherwise a custom food, readable by its owner, the owner's trainer and
--   (for a trainer's foods) the trainer's clients.
-- - meal_plans > meal_slots (meals) > meal_options (alternatives) > meal_items (food + grams).
--   The trainer builds them for a linked client; the client reads their own.

-- ---------------------------------------------------------------------------
-- Targets
-- ---------------------------------------------------------------------------
create table public.nutrition_targets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  kcal int check (kcal between 0 and 20000),
  protein_g int check (protein_g between 0 and 2000),
  carbs_g int check (carbs_g between 0 and 2000),
  fat_g int check (fat_g between 0 and 2000),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.nutrition_targets enable row level security;

create or replace function public._nutrition_targets_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
revoke all on function public._nutrition_targets_stamp() from public, anon;
create trigger nutrition_targets_stamp before insert or update on public.nutrition_targets
  for each row execute function public._nutrition_targets_stamp();

create policy "nutrition_targets: read own" on public.nutrition_targets for select to authenticated
  using (user_id = (select auth.uid()));
-- A client with a trainer cannot change their targets; the trainer does.
create policy "nutrition_targets: self-coached write" on public.nutrition_targets for all to authenticated
  using (user_id = (select auth.uid()) and not exists (select 1 from public.trainer_clients tc where tc.client_id = (select auth.uid())))
  with check (user_id = (select auth.uid()) and not exists (select 1 from public.trainer_clients tc where tc.client_id = (select auth.uid())));
create policy "nutrition_targets: trainer manages client" on public.nutrition_targets for all to authenticated
  using (user_id in (select public.my_client_ids()))
  with check (user_id in (select public.my_client_ids()));

-- ---------------------------------------------------------------------------
-- Foods
-- ---------------------------------------------------------------------------
create table public.foods (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users (id) on delete cascade,
  source text not null check (source in ('off', 'custom')),
  barcode text check (barcode ~ '^[0-9]{4,14}$'),
  name text not null check (char_length(name) between 1 and 200),
  brand text check (char_length(brand) <= 200),
  kcal numeric not null check (kcal between 0 and 1000),
  protein_g numeric not null check (protein_g between 0 and 100),
  carbs_g numeric not null check (carbs_g between 0 and 100),
  fat_g numeric not null check (fat_g between 0 and 100),
  serving_g numeric check (serving_g > 0 and serving_g <= 5000),
  created_at timestamptz not null default now(),
  -- Shared rows are Open Food Facts products; custom rows always have an owner.
  check ((source = 'off' and owner_id is null and barcode is not null) or (source = 'custom' and owner_id is not null))
);
create unique index foods_off_barcode on public.foods (barcode) where owner_id is null;
create index foods_owner on public.foods (owner_id) where owner_id is not null;
alter table public.foods enable row level security;

create policy "foods: read shared, own, trainer's and clients'" on public.foods for select to authenticated
  using (
    owner_id is null
    or owner_id = (select auth.uid())
    or owner_id in (select public.my_client_ids())
    or owner_id in (select tc.trainer_id from public.trainer_clients tc where tc.client_id = (select auth.uid()))
  );
create policy "foods: manage own custom" on public.foods for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and source = 'custom');

-- Store an Open Food Facts product in the shared cache (or return the cached row for that barcode).
-- Values are per 100 g. The first stored copy wins, so one user cannot rewrite a product for everyone.
create or replace function public.cache_off_food(
  p_barcode text, p_name text, p_brand text,
  p_kcal numeric, p_protein_g numeric, p_carbs_g numeric, p_fat_g numeric, p_serving_g numeric default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := left(trim(coalesce(p_name, '')), 200);
  v_brand text := nullif(left(trim(coalesce(p_brand, '')), 200), '');
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_barcode is null or p_barcode !~ '^[0-9]{4,14}$' then
    raise exception 'Invalid barcode.' using errcode = '22023';
  end if;
  if v_name = '' then
    raise exception 'Food needs a name.' using errcode = '22023';
  end if;
  if p_kcal is null or p_kcal < 0 or p_kcal > 1000
     or p_protein_g is null or p_protein_g < 0 or p_protein_g > 100
     or p_carbs_g is null or p_carbs_g < 0 or p_carbs_g > 100
     or p_fat_g is null or p_fat_g < 0 or p_fat_g > 100
     or p_protein_g + p_carbs_g + p_fat_g > 105 then
    raise exception 'Nutrition values are out of range.' using errcode = '22023';
  end if;
  if p_serving_g is not null and (p_serving_g <= 0 or p_serving_g > 5000) then
    raise exception 'Serving size is out of range.' using errcode = '22023';
  end if;

  select id into v_id from public.foods where owner_id is null and barcode = p_barcode;
  if v_id is not null then
    return v_id;
  end if;
  insert into public.foods (owner_id, source, barcode, name, brand, kcal, protein_g, carbs_g, fat_g, serving_g)
  values (null, 'off', p_barcode, v_name, v_brand,
          round(p_kcal, 1), round(p_protein_g, 2), round(p_carbs_g, 2), round(p_fat_g, 2), round(p_serving_g, 1))
  on conflict (barcode) where owner_id is null do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.foods where owner_id is null and barcode = p_barcode;
  end if;
  return v_id;
end $$;
revoke all on function public.cache_off_food(text, text, text, numeric, numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.cache_off_food(text, text, text, numeric, numeric, numeric, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- Meal plans
-- ---------------------------------------------------------------------------
create table public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references auth.users (id) on delete cascade,
  trainer_id uuid references auth.users (id) on delete set null,
  name text not null check (char_length(name) between 1 and 100),
  active boolean not null default false,
  created_at timestamptz not null default now()
);
create index meal_plans_client on public.meal_plans (client_id);
-- At most one active plan per client.
create unique index meal_plans_one_active on public.meal_plans (client_id) where active;
alter table public.meal_plans enable row level security;

create table public.meal_slots (
  id uuid primary key default gen_random_uuid(),
  meal_plan_id uuid not null references public.meal_plans (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  position int not null default 0
);
create index meal_slots_plan on public.meal_slots (meal_plan_id);
alter table public.meal_slots enable row level security;

create table public.meal_options (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null references public.meal_slots (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  position int not null default 0
);
create index meal_options_slot on public.meal_options (slot_id);
alter table public.meal_options enable row level security;

create table public.meal_items (
  id uuid primary key default gen_random_uuid(),
  option_id uuid not null references public.meal_options (id) on delete cascade,
  food_id uuid not null references public.foods (id) on delete cascade,
  grams numeric not null check (grams > 0 and grams <= 5000)
);
create index meal_items_option on public.meal_items (option_id);
alter table public.meal_items enable row level security;

-- Client of the plan a slot / option belongs to (security definer: no RLS recursion, cheap policies).
create or replace function public._meal_slot_client(p_slot uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select p.client_id from public.meal_slots s join public.meal_plans p on p.id = s.meal_plan_id where s.id = p_slot
$$;
create or replace function public._meal_option_client(p_option uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select p.client_id from public.meal_options o join public.meal_slots s on s.id = o.slot_id
    join public.meal_plans p on p.id = s.meal_plan_id where o.id = p_option
$$;
revoke all on function public._meal_slot_client(uuid) from public, anon;
revoke all on function public._meal_option_client(uuid) from public, anon;
grant execute on function public._meal_slot_client(uuid) to authenticated;
grant execute on function public._meal_option_client(uuid) to authenticated;

create policy "meal_plans: client reads own" on public.meal_plans for select to authenticated
  using (client_id = (select auth.uid()));
create policy "meal_plans: trainer reads client" on public.meal_plans for select to authenticated
  using (client_id in (select public.my_client_ids()));
create policy "meal_plans: trainer creates for client" on public.meal_plans for insert to authenticated
  with check (client_id in (select public.my_client_ids()) and trainer_id = (select auth.uid()));
create policy "meal_plans: trainer edits client" on public.meal_plans for update to authenticated
  using (client_id in (select public.my_client_ids()))
  with check (client_id in (select public.my_client_ids()));
create policy "meal_plans: trainer deletes client" on public.meal_plans for delete to authenticated
  using (client_id in (select public.my_client_ids()));

create policy "meal_slots: client reads own" on public.meal_slots for select to authenticated
  using (exists (select 1 from public.meal_plans p where p.id = meal_plan_id and p.client_id = (select auth.uid())));
create policy "meal_slots: trainer manages client" on public.meal_slots for all to authenticated
  using (exists (select 1 from public.meal_plans p where p.id = meal_plan_id and p.client_id in (select public.my_client_ids())))
  with check (exists (select 1 from public.meal_plans p where p.id = meal_plan_id and p.client_id in (select public.my_client_ids())));

create policy "meal_options: client reads own" on public.meal_options for select to authenticated
  using (public._meal_slot_client(slot_id) = (select auth.uid()));
create policy "meal_options: trainer manages client" on public.meal_options for all to authenticated
  using (public._meal_slot_client(slot_id) in (select public.my_client_ids()))
  with check (public._meal_slot_client(slot_id) in (select public.my_client_ids()));

create policy "meal_items: client reads own" on public.meal_items for select to authenticated
  using (public._meal_option_client(option_id) = (select auth.uid()));
create policy "meal_items: trainer manages client" on public.meal_items for all to authenticated
  using (public._meal_option_client(option_id) in (select public.my_client_ids()))
  with check (
    public._meal_option_client(option_id) in (select public.my_client_ids())
    -- The client must be able to see the food: shared, the trainer's own, or the client's own.
    and exists (
      select 1 from public.foods f where f.id = food_id
        and (f.owner_id is null or f.owner_id = (select auth.uid()) or f.owner_id = public._meal_option_client(option_id))
    )
  );

-- ---------------------------------------------------------------------------
-- Food log
-- ---------------------------------------------------------------------------
create table public.food_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null,
  meal text check (char_length(meal) <= 60),
  name text not null check (char_length(name) between 1 and 200),
  grams numeric check (grams >= 0 and grams <= 5000),
  kcal numeric check (kcal >= 0 and kcal <= 20000),
  protein_g numeric check (protein_g >= 0 and protein_g <= 2000),
  carbs_g numeric check (carbs_g >= 0 and carbs_g <= 2000),
  fat_g numeric check (fat_g >= 0 and fat_g <= 2000),
  food_id uuid references public.foods (id) on delete set null,
  meal_option_id uuid references public.meal_options (id) on delete set null,
  created_at timestamptz not null default now()
);
create index food_logs_user_day on public.food_logs (user_id, day);
alter table public.food_logs enable row level security;

create policy "food_logs: own" on public.food_logs for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "food_logs: trainer reads client" on public.food_logs for select to authenticated
  using (user_id in (select public.my_client_ids()));
