-- Friends (martyn): add by username, accept/decline. Friends can see each other's
-- completed workouts (exercises + reps) but NEVER weights. All reads go through
-- security-definer functions that only return reps, so the sets table stays private.

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester uuid not null references auth.users (id) on delete cascade,
  addressee uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (requester <> addressee)
);
create unique index friendships_pair_idx on public.friendships (least(requester, addressee), greatest(requester, addressee));
create index friendships_addressee_idx on public.friendships (addressee);

alter table public.friendships enable row level security;
-- Read-only through RLS; every change goes through the functions below.
create policy "friendships: read own" on public.friendships for select to authenticated
  using ((select auth.uid()) in (requester, addressee));

-- Username of an app account (synthetic email local part), null for anything else.
create or replace function public._username(p_uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select split_part(u.email, '@', 1) from auth.users u
  where u.id = p_uid and u.email like '%@users.workout-tracker.invalid'
$$;
revoke all on function public._username(uuid) from public, anon, authenticated;

create or replace function public.send_friend_request(p_username text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  them uuid;
  existing public.friendships;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  select u.id into them from auth.users u
  where u.email = lower(trim(p_username)) || '@users.workout-tracker.invalid';
  if them is null then raise exception 'No user called "%".', trim(p_username) using errcode = 'P0002'; end if;
  if them = me then raise exception 'That''s you!' using errcode = '22023'; end if;

  select * into existing from public.friendships f
  where least(f.requester, f.addressee) = least(me, them) and greatest(f.requester, f.addressee) = greatest(me, them);

  if found then
    if existing.status = 'accepted' then return 'already_friends'; end if;
    if existing.requester = me then return 'already_sent'; end if;
    -- They already asked me: sending back counts as accepting.
    update public.friendships set status = 'accepted', responded_at = now() where id = existing.id;
    return 'accepted';
  end if;

  if (select count(*) from public.friendships f where f.requester = me and f.status = 'pending') >= 50 then
    raise exception 'Too many pending requests.' using errcode = '53400';
  end if;
  insert into public.friendships (requester, addressee) values (me, them);
  return 'sent';
end $$;

create or replace function public.respond_friend_request(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_accept then
    update public.friendships set status = 'accepted', responded_at = now()
    where id = p_id and addressee = auth.uid() and status = 'pending';
  else
    delete from public.friendships where id = p_id and addressee = auth.uid() and status = 'pending';
  end if;
  if not found then raise exception 'Request not found.' using errcode = 'P0002'; end if;
end $$;

-- Cancel my own request, or unfriend.
create or replace function public.remove_friendship(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.friendships where id = p_id and auth.uid() in (requester, addressee);
end $$;

create or replace function public.list_friendships()
returns table (id uuid, friend_id uuid, username text, status text, direction text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select f.id,
         case when f.requester = auth.uid() then f.addressee else f.requester end,
         public._username(case when f.requester = auth.uid() then f.addressee else f.requester end),
         f.status,
         case when f.requester = auth.uid() then 'outgoing' else 'incoming' end,
         f.created_at
  from public.friendships f
  where auth.uid() in (f.requester, f.addressee)
  order by f.status, f.created_at desc
$$;

-- A friend's completed workouts: names, exercises and reps only. No weights, no notes.
create or replace function public.friend_workouts(p_friend uuid, p_limit int default 20)
returns table (session_id uuid, name text, started_at timestamptz, completed_at timestamptz, exercises jsonb)
language sql stable security definer set search_path = '' as $$
  select ws.id, ws.name, ws.started_at, ws.completed_at,
    coalesce((
      select jsonb_agg(jsonb_build_object('name', e.name, 'reps', r.reps) order by se.sort_order)
      from public.session_exercises se
      join public.exercises e on e.id = se.exercise_id
      cross join lateral (
        select coalesce(jsonb_agg(s.reps order by s.set_number), '[]'::jsonb) as reps
        from public.sets s
        where s.session_exercise_id = se.id and s.is_completed and s.set_type <> 'warmup'
      ) r
      where se.session_id = ws.id and jsonb_array_length(r.reps) > 0
    ), '[]'::jsonb)
  from public.workout_sessions ws
  where ws.user_id = p_friend
    and ws.status = 'completed'
    and exists (
      select 1 from public.friendships f
      where f.status = 'accepted'
        and ((f.requester = auth.uid() and f.addressee = p_friend) or (f.addressee = auth.uid() and f.requester = p_friend))
    )
  order by ws.started_at desc
  limit least(greatest(p_limit, 1), 100)
$$;

revoke all on function public.send_friend_request(text), public.respond_friend_request(uuid, boolean),
  public.remove_friendship(uuid), public.list_friendships(), public.friend_workouts(uuid, int) from public, anon;
grant execute on function public.send_friend_request(text), public.respond_friend_request(uuid, boolean),
  public.remove_friendship(uuid), public.list_friendships(), public.friend_workouts(uuid, int) to authenticated;
