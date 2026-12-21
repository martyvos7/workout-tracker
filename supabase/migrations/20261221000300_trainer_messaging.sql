-- Messaging is now trainer <-> client only (martyn, 2026-12-21). Friends can no longer message.
-- Same messages table and RPCs as before; only who may talk changes (_can_message instead of _are_friends).
-- Old friend messages stay in the table but can't be read or sent through the RPCs any more.

create or replace function public._can_message(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trainer_clients tc
    where (tc.trainer_id = a and tc.client_id = b) or (tc.trainer_id = b and tc.client_id = a))
$$;
revoke all on function public._can_message(uuid, uuid) from public, anon;
-- Needed by the messages read policy; it only answers whether two accounts are linked.
grant execute on function public._can_message(uuid, uuid) to authenticated;

-- The table's own read policy let either party read any of their messages directly; limit it to
-- trainer/client pairs too, so old friend chats aren't readable.
drop policy if exists "messages: read own" on public.messages;
create policy "messages: read own trainer chats" on public.messages for select to authenticated
  using ((select auth.uid()) in (sender, recipient) and public._can_message(sender, recipient));

create or replace function public.send_chat_message(p_to uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_id uuid;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if not public._can_message(me, p_to) then raise exception 'You can only message your trainer or your clients.' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Message is empty.' using errcode = '22023'; end if;
  if (select count(*) from public.messages m where m.sender = me and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Slow down a little.' using errcode = '53400';
  end if;
  insert into public.messages (sender, recipient, body) values (me, p_to, left(trim(p_body), 1000)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.get_chat(p_friend uuid, p_limit int default 100)
returns table (id uuid, mine boolean, body text, created_at timestamptz, read_at timestamptz, hearted_by_me boolean, hearted_by_them boolean)
language sql stable security definer set search_path = '' as $$
  select * from (
    select m.id, m.sender = auth.uid(), m.body, m.created_at, m.read_at,
           auth.uid() = any(m.hearted_by), p_friend = any(m.hearted_by)
    from public.messages m
    where public._can_message(auth.uid(), p_friend)
      and ((m.sender = auth.uid() and m.recipient = p_friend) or (m.sender = p_friend and m.recipient = auth.uid()))
    order by m.created_at desc
    limit least(greatest(p_limit, 1), 300)
  ) t order by t.created_at
$$;

create or replace function public.unread_message_counts()
returns table (friend_id uuid, unread int)
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.messages m set delivered_at = now()
  where m.recipient = auth.uid() and m.delivered_at is null and public._can_message(auth.uid(), m.sender);
  return query
    select m.sender, count(*)::int from public.messages m
    where m.recipient = auth.uid() and m.read_at is null and public._can_message(auth.uid(), m.sender)
    group by m.sender;
end $$;

create or replace function public.get_chat_v2(p_friend uuid, p_limit int default 100)
returns table (id uuid, mine boolean, body text, created_at timestamptz, delivered_at timestamptz, read_at timestamptz, hearted_by_me boolean, hearted_by_them boolean)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public._can_message(auth.uid(), p_friend) then return; end if;
  update public.messages m set delivered_at = now()
  where m.recipient = auth.uid() and m.sender = p_friend and m.delivered_at is null;
  return query
    select * from (
      select m.id, m.sender = auth.uid(), m.body, m.created_at, m.delivered_at, m.read_at,
             auth.uid() = any(m.hearted_by), p_friend = any(m.hearted_by)
      from public.messages m
      where (m.sender = auth.uid() and m.recipient = p_friend) or (m.sender = p_friend and m.recipient = auth.uid())
      order by m.created_at desc
      limit least(greatest(p_limit, 1), 300)
    ) t order by t.created_at;
end $$;

create or replace function public.toggle_message_heart(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); now_on boolean;
begin
  update public.messages
  set hearted_by = case when me = any(hearted_by) then array_remove(hearted_by, me) else array_append(hearted_by, me) end
  where id = p_id and me in (sender, recipient) and public._can_message(sender, recipient)
  returning me = any(hearted_by) into now_on;
  if not found then raise exception 'Message not found.' using errcode = 'P0002'; end if;
  return now_on;
end $$;

create or replace function public.set_typing(p_friend uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public._can_message(auth.uid(), p_friend) then return; end if;
  insert into public.chat_typing (user_id, friend_id, at) values (auth.uid(), p_friend, now())
  on conflict (user_id, friend_id) do update set at = now();
end $$;

create or replace function public.friend_typing(p_friend uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.chat_typing t
    where t.user_id = p_friend and t.friend_id = auth.uid() and t.at > now() - interval '6 seconds')
    and public._can_message(auth.uid(), p_friend)
$$;

-- Inbox: everyone I can message (my clients, or my trainer) with the latest message and unread count.
create or replace function public.chat_threads()
returns table (
  other_id uuid, username text, avatar_url text, role text,
  last_body text, last_at timestamptz, last_mine boolean, unread int
)
language sql stable security definer set search_path = '' as $$
  with people as (
    select tc.client_id as other_id, 'client'::text as role from public.trainer_clients tc where tc.trainer_id = auth.uid()
    union all
    select tc.trainer_id, 'trainer' from public.trainer_clients tc where tc.client_id = auth.uid()
  )
  select p.other_id,
    coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)),
    pr.avatar_url, p.role,
    last.body, last.created_at, last.sender = auth.uid(),
    (select count(*)::int from public.messages m
      where m.recipient = auth.uid() and m.sender = p.other_id and m.read_at is null)
  from people p
  join auth.users u on u.id = p.other_id
  left join public.profiles pr on pr.id = p.other_id
  left join lateral (
    select m.body, m.created_at, m.sender from public.messages m
    where (m.sender = auth.uid() and m.recipient = p.other_id) or (m.sender = p.other_id and m.recipient = auth.uid())
    order by m.created_at desc limit 1
  ) last on true
  order by last.created_at desc nulls last, 2
$$;
revoke all on function public.chat_threads() from public, anon;
grant execute on function public.chat_threads() to authenticated;
