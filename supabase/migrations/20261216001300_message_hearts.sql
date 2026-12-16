-- Double-tap to heart a chat message (martyn). Either person in the chat can heart any message.
alter table public.messages add column if not exists hearted_by uuid[] not null default '{}';

create or replace function public.toggle_message_heart(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); now_on boolean;
begin
  update public.messages
  set hearted_by = case when me = any(hearted_by) then array_remove(hearted_by, me) else array_append(hearted_by, me) end
  where id = p_id and me in (sender, recipient) and public._are_friends(sender, recipient)
  returning me = any(hearted_by) into now_on;
  if not found then raise exception 'Message not found.' using errcode = 'P0002'; end if;
  return now_on;
end $$;
revoke all on function public.toggle_message_heart(uuid) from public, anon;
grant execute on function public.toggle_message_heart(uuid) to authenticated;

drop function if exists public.get_chat(uuid, int);
create function public.get_chat(p_friend uuid, p_limit int default 100)
returns table (id uuid, mine boolean, body text, created_at timestamptz, read_at timestamptz, hearted_by_me boolean, hearted_by_them boolean)
language sql stable security definer set search_path = '' as $$
  select * from (
    select m.id, m.sender = auth.uid(), m.body, m.created_at, m.read_at,
           auth.uid() = any(m.hearted_by), p_friend = any(m.hearted_by)
    from public.messages m
    where public._are_friends(auth.uid(), p_friend)
      and ((m.sender = auth.uid() and m.recipient = p_friend) or (m.sender = p_friend and m.recipient = auth.uid()))
    order by m.created_at desc
    limit least(greatest(p_limit, 1), 300)
  ) t order by t.created_at
$$;
revoke all on function public.get_chat(uuid, int) from public, anon;
grant execute on function public.get_chat(uuid, int) to authenticated;
