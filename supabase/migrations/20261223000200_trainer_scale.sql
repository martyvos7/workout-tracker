-- Room for trainers with hundreds of clients (martyn, 2026-12-23: "optimize my trainer panel for like 300 clients").
-- 1. chat_threads(): the latest message per person now uses messages_pair_idx, and unread messages are
--    counted once. Before, every client meant a scan of all messages (seconds with 300 clients, on
--    every refresh). Same columns, same rows, same order.
-- 2. A trainer can have 1000 clients instead of 200.
-- Only functions change; no data and no access rules.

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
  ),
  waiting as (
    select m.sender, count(*)::int as n from public.messages m
    where m.recipient = auth.uid() and m.read_at is null
    group by m.sender
  )
  select p.other_id,
    coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)),
    pr.avatar_url, p.role,
    coalesce(last.body,
      case when last.voice_path is not null then 'Voice message'
           when last.ref_session_id is not null then 'Shared a workout'
           when last.ref_day_id is not null then 'Shared a plan day' end),
    last.created_at, last.sender = auth.uid(),
    coalesce(w.n, 0)
  from people p
  join auth.users u on u.id = p.other_id
  left join public.profiles pr on pr.id = p.other_id
  left join waiting w on w.sender = p.other_id
  left join lateral (
    select m.body, m.created_at, m.sender, m.ref_session_id, m.ref_day_id, m.voice_path from public.messages m
    -- Written like the index messages_pair_idx, so it goes straight to the newest message of the pair.
    where least(m.sender, m.recipient) = least(auth.uid(), p.other_id)
      and greatest(m.sender, m.recipient) = greatest(auth.uid(), p.other_id)
    order by m.created_at desc limit 1
  ) last on true
  order by last.created_at desc nulls last, 2
$$;

-- The limit sits inside two longer functions. Change just that number in the version that is there now,
-- so nothing else in them can be undone by accident.
do $do$
declare
  f regprocedure;
  def text;
begin
  foreach f in array array[
    'public.trainer_create_client(text, text, text)'::regprocedure,
    'public.accept_invite(text)'::regprocedure
  ] loop
    def := pg_get_functiondef(f);
    if position('>= 1000 then' in def) > 0 then continue; end if;
    if position('>= 200 then' in def) = 0 then
      raise exception 'Client limit not found in %', f;
    end if;
    execute replace(def, '>= 200 then', '>= 1000 then');
  end loop;
end $do$;
