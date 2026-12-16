-- Friend messaging (martyn): one-to-one text chat between accepted friends.
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references auth.users (id) on delete cascade,
  recipient uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index messages_pair_idx on public.messages (least(sender, recipient), greatest(sender, recipient), created_at desc);
create index messages_unread_idx on public.messages (recipient) where read_at is null;
alter table public.messages enable row level security;
create policy "messages: read own" on public.messages for select to authenticated
  using ((select auth.uid()) in (sender, recipient));

create or replace function public._are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.friendships f where f.status = 'accepted'
    and ((f.requester = a and f.addressee = b) or (f.requester = b and f.addressee = a)))
$$;
revoke all on function public._are_friends(uuid, uuid) from public, anon, authenticated;

create or replace function public.send_chat_message(p_to uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_id uuid;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if not public._are_friends(me, p_to) then raise exception 'You can only message friends.' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Message is empty.' using errcode = '22023'; end if;
  if (select count(*) from public.messages m where m.sender = me and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Slow down a little.' using errcode = '53400';
  end if;
  insert into public.messages (sender, recipient, body) values (me, p_to, left(trim(p_body), 1000)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.get_chat(p_friend uuid, p_limit int default 100)
returns table (id uuid, mine boolean, body text, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select * from (
    select m.id, m.sender = auth.uid(), m.body, m.created_at, m.read_at
    from public.messages m
    where public._are_friends(auth.uid(), p_friend)
      and ((m.sender = auth.uid() and m.recipient = p_friend) or (m.sender = p_friend and m.recipient = auth.uid()))
    order by m.created_at desc
    limit least(greatest(p_limit, 1), 300)
  ) t order by t.created_at
$$;

create or replace function public.mark_chat_read(p_friend uuid) returns void
language sql security definer set search_path = '' as $$
  update public.messages set read_at = now() where recipient = auth.uid() and sender = p_friend and read_at is null
$$;

create or replace function public.unread_message_counts()
returns table (friend_id uuid, unread int)
language sql stable security definer set search_path = '' as $$
  select m.sender, count(*)::int from public.messages m
  where m.recipient = auth.uid() and m.read_at is null and public._are_friends(auth.uid(), m.sender)
  group by m.sender
$$;

revoke all on function public.send_chat_message(uuid, text), public.get_chat(uuid, int), public.mark_chat_read(uuid), public.unread_message_counts() from public, anon;
grant execute on function public.send_chat_message(uuid, text), public.get_chat(uuid, int), public.mark_chat_read(uuid), public.unread_message_counts() to authenticated;
