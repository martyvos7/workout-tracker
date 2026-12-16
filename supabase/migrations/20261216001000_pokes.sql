-- "1 more rep!" pokes between friends (martyn). Shown in-app the next time the friend opens it.
create table public.pokes (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  seen_at timestamptz
);
create index pokes_to_unseen_idx on public.pokes (to_user) where seen_at is null;
alter table public.pokes enable row level security;
create policy "pokes: read own" on public.pokes for select to authenticated
  using ((select auth.uid()) in (from_user, to_user));

create or replace function public.poke_friend(p_friend uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if not exists (
    select 1 from public.friendships f where f.status = 'accepted'
      and ((f.requester = me and f.addressee = p_friend) or (f.addressee = me and f.requester = p_friend))
  ) then raise exception 'You can only poke friends.' using errcode = '42501'; end if;
  if exists (select 1 from public.pokes p where p.from_user = me and p.to_user = p_friend and p.created_at > now() - interval '30 seconds') then
    raise exception 'Easy! You just poked them.' using errcode = '53400';
  end if;
  insert into public.pokes (from_user, to_user) values (me, p_friend);
end $$;

create or replace function public.my_unseen_pokes()
returns table (id uuid, from_username text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, public._username(p.from_user), p.created_at
  from public.pokes p where p.to_user = auth.uid() and p.seen_at is null
  order by p.created_at desc limit 50
$$;

create or replace function public.mark_pokes_seen() returns void
language sql security definer set search_path = '' as $$
  update public.pokes set seen_at = now() where to_user = auth.uid() and seen_at is null
$$;

revoke all on function public.poke_friend(uuid), public.my_unseen_pokes(), public.mark_pokes_seen() from public, anon;
grant execute on function public.poke_friend(uuid), public.my_unseen_pokes(), public.mark_pokes_seen() to authenticated;
