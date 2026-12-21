-- Client intake form and consent history (ONB-3, 2026-12-22).
-- intake_responses: one row per client with their answers (goals, experience, injuries, equipment,
-- food). The client reads/writes their own; their trainer reads it.
-- consents: append-only history of consent choices. The newest row per kind is the current choice.
-- The client adds rows for themselves; nobody can change or delete a row. Their trainer reads them.

create table if not exists public.intake_responses (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  answers jsonb not null default '{}'::jsonb
    check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 16000),
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.intake_responses enable row level security;

create policy "intake: own" on public.intake_responses for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "intake: trainer reads client" on public.intake_responses for select to authenticated
  using (user_id in (select public.my_client_ids()));
revoke all on public.intake_responses from anon;

-- Server-side times: submitted_at is set once, updated_at on every change.
create or replace function public.intake_times() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.submitted_at := now();
  else
    new.submitted_at := old.submitted_at;
    new.user_id := old.user_id;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke execute on function public.intake_times() from public, anon, authenticated;
drop trigger if exists intake_times on public.intake_responses;
create trigger intake_times before insert or update on public.intake_responses
  for each row execute function public.intake_times();

create table if not exists public.consents (
  -- Increasing id breaks ties between rows recorded in the same instant.
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- coaching: trainer may see my training, nutrition, photos and health info (required to be coached).
  -- marketing_photos: my photos may be used in marketing (optional, off unless chosen).
  kind text not null check (kind in ('coaching', 'marketing_photos')),
  granted boolean not null,
  recorded_at timestamptz not null default now()
);
create index if not exists consents_user_kind_idx on public.consents (user_id, kind, recorded_at desc, id desc);
alter table public.consents enable row level security;

create policy "consents: read own" on public.consents for select to authenticated
  using (user_id = (select auth.uid()));
create policy "consents: add own" on public.consents for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "consents: trainer reads client" on public.consents for select to authenticated
  using (user_id in (select public.my_client_ids()));
-- Append-only: no update or delete for anyone but the database owner.
revoke all on public.consents from anon;
revoke update, delete, truncate on public.consents from authenticated;

create or replace function public.consents_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.recorded_at := clock_timestamp();
  return new;
end $$;
revoke execute on function public.consents_stamp() from public, anon, authenticated;
drop trigger if exists consents_stamp on public.consents;
create trigger consents_stamp before insert on public.consents
  for each row execute function public.consents_stamp();
