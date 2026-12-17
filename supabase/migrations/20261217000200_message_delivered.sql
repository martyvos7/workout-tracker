-- Delivered / Read receipts (martyn). A message is "delivered" once the recipient's app
-- has fetched it (unread badge poll or opening the chat), and "read" once they open the chat.
alter table public.messages add column if not exists delivered_at timestamptz;
update public.messages set delivered_at = coalesce(read_at, created_at) where delivered_at is null and read_at is not null;

create or replace function public.unread_message_counts()
returns table (friend_id uuid, unread int)
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.messages m set delivered_at = now()
  where m.recipient = auth.uid() and m.delivered_at is null;
  return query
    select m.sender, count(*)::int from public.messages m
    where m.recipient = auth.uid() and m.read_at is null and public._are_friends(auth.uid(), m.sender)
    group by m.sender;
end $$;

create or replace function public.mark_chat_read(p_friend uuid) returns void
language sql security definer set search_path = '' as $$
  update public.messages set read_at = now(), delivered_at = coalesce(delivered_at, now())
  where recipient = auth.uid() and sender = p_friend and read_at is null
$$;

create or replace function public.get_chat_v2(p_friend uuid, p_limit int default 100)
returns table (id uuid, mine boolean, body text, created_at timestamptz, delivered_at timestamptz, read_at timestamptz, hearted_by_me boolean, hearted_by_them boolean)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public._are_friends(auth.uid(), p_friend) then return; end if;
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
revoke all on function public.get_chat_v2(uuid, int) from public, anon;
grant execute on function public.get_chat_v2(uuid, int) to authenticated;
