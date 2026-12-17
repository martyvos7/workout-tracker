-- Typing indicator (martyn): a heartbeat row per (typer, friend); "typing" = beat in the last 6s.
create table if not exists public.chat_typing (
  user_id uuid not null references auth.users (id) on delete cascade,
  friend_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now(),
  primary key (user_id, friend_id)
);
alter table public.chat_typing enable row level security;

create or replace function public.set_typing(p_friend uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public._are_friends(auth.uid(), p_friend) then return; end if;
  insert into public.chat_typing (user_id, friend_id, at) values (auth.uid(), p_friend, now())
  on conflict (user_id, friend_id) do update set at = now();
end $$;

create or replace function public.clear_typing(p_friend uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_typing where user_id = auth.uid() and friend_id = p_friend
$$;

create or replace function public.friend_typing(p_friend uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.chat_typing t
    where t.user_id = p_friend and t.friend_id = auth.uid() and t.at > now() - interval '6 seconds')
    and public._are_friends(auth.uid(), p_friend)
$$;

revoke all on function public.set_typing(uuid), public.clear_typing(uuid), public.friend_typing(uuid) from public, anon;
grant execute on function public.set_typing(uuid), public.clear_typing(uuid), public.friend_typing(uuid) to authenticated;
