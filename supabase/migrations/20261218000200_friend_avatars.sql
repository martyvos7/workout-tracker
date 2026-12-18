-- Profile pictures of accepted friends only (nothing else from their profile).
create or replace function public.friend_avatars()
returns table (friend_id uuid, avatar_url text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.avatar_url
  from public.friendships f
  join public.profiles p on p.id = case when f.requester = auth.uid() then f.addressee else f.requester end
  where f.status = 'accepted'
    and auth.uid() in (f.requester, f.addressee)
    and p.avatar_url is not null
$$;
revoke all on function public.friend_avatars() from public, anon;
grant execute on function public.friend_avatars() to authenticated;
