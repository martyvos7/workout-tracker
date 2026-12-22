-- "Last seen" on the Friends list: when someone last had the app open.
-- The app pings touch_last_seen() while it's in the foreground (throttled client side);
-- accepted friends can read only the timestamp, nothing else.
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

create or replace function public.friends_last_seen()
returns table (friend_id uuid, last_seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.last_seen_at
  from public.friendships f
  join public.profiles p on p.id = case when f.requester = auth.uid() then f.addressee else f.requester end
  where f.status = 'accepted'
    and auth.uid() in (f.requester, f.addressee)
    and p.last_seen_at is not null
$$;
revoke all on function public.friends_last_seen() from public, anon;
grant execute on function public.friends_last_seen() to authenticated;
