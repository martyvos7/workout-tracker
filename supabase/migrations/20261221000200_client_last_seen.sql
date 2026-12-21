-- "Last seen" for a trainer's clients (martyn, 2026-12-21): when each client last had the app open.
-- Uses profiles.last_seen_at, pinged by touch_last_seen() (added with the friends "last seen";
-- repeated here with if-not-exists / create-or-replace so this migration stands on its own).
alter table public.profiles add column if not exists last_seen_at timestamptz;

create or replace function public.touch_last_seen()
returns void
language sql volatile security definer set search_path = '' as $$
  update public.profiles
     set last_seen_at = now()
   where id = auth.uid()
     and (last_seen_at is null or last_seen_at < now() - interval '30 seconds')
$$;
revoke all on function public.touch_last_seen() from public, anon;
grant execute on function public.touch_last_seen() to authenticated;

create or replace function public.trainer_clients_last_seen()
returns table (client_id uuid, last_seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.last_seen_at
  from public.trainer_clients tc
  join public.profiles p on p.id = tc.client_id
  where tc.trainer_id = auth.uid() and p.last_seen_at is not null
$$;
revoke all on function public.trainer_clients_last_seen() from public, anon;
grant execute on function public.trainer_clients_last_seen() to authenticated;
