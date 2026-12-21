-- Reference a plan day (from the client's split) in a trainer <-> client message (martyn, 2026-12-21).
alter table public.messages
  add column if not exists ref_day_id uuid references public.workout_days (id) on delete set null;
-- Body is optional when something is referenced. A referenced workout or day that is later deleted
-- leaves the message without a body, so only the length is checked now.
alter table public.messages drop constraint if exists messages_body_or_ref;
alter table public.messages add constraint messages_body_len check (body is null or char_length(body) between 1 and 1000);

-- The client's plan days (active splits and days), to pick one to reference.
create or replace function public.chat_days(p_other uuid)
returns table (day_id uuid, day_name text, split_name text, exercise_count int)
language sql stable security definer set search_path = '' as $$
  select d.id, d.name, s.name,
    (select count(*)::int from public.planned_exercises pe where pe.workout_day_id = d.id)
  from public.workout_days d
  join public.training_splits s on s.id = d.split_id
  where d.user_id = public._client_of_pair(auth.uid(), p_other)
    and d.archived_at is null and s.archived_at is null
  order by s.sort_order, s.created_at, d.sort_order
$$;
revoke all on function public.chat_days(uuid) from public, anon;
grant execute on function public.chat_days(uuid) to authenticated;

create or replace function public.send_chat_message_v3(p_to uuid, p_body text, p_session uuid default null, p_day uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_id uuid; v_body text := nullif(left(trim(coalesce(p_body, '')), 1000), '');
  v_client uuid;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if not public._can_message(me, p_to) then raise exception 'You can only message your trainer or your clients.' using errcode = '42501'; end if;
  if v_body is null and p_session is null and p_day is null then raise exception 'Message is empty.' using errcode = '22023'; end if;
  v_client := public._client_of_pair(me, p_to);
  if p_session is not null and not exists (select 1 from public.workout_sessions ws where ws.id = p_session and ws.user_id = v_client) then
    raise exception 'That workout can''t be shared here.' using errcode = '42501';
  end if;
  if p_day is not null and not exists (select 1 from public.workout_days d where d.id = p_day and d.user_id = v_client) then
    raise exception 'That plan day can''t be shared here.' using errcode = '42501';
  end if;
  if (select count(*) from public.messages m where m.sender = me and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Slow down a little.' using errcode = '53400';
  end if;
  insert into public.messages (sender, recipient, body, ref_session_id, ref_day_id)
  values (me, p_to, v_body, p_session, p_day) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.send_chat_message_v3(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.send_chat_message_v3(uuid, text, uuid, uuid) to authenticated;

create or replace function public.get_chat_v4(p_friend uuid, p_limit int default 100)
returns table (
  id uuid, mine boolean, body text, created_at timestamptz, delivered_at timestamptz, read_at timestamptz,
  hearted_by_me boolean, hearted_by_them boolean,
  ref_session_id uuid, ref_name text, ref_started_at timestamptz, ref_exercise_count int, ref_set_count int,
  ref_day_id uuid, ref_day_name text, ref_split_name text, ref_day_exercise_count int,
  had_ref boolean
)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public._can_message(auth.uid(), p_friend) then return; end if;
  update public.messages m set delivered_at = now()
  where m.recipient = auth.uid() and m.sender = p_friend and m.delivered_at is null;
  return query
    select * from (
      select m.id, m.sender = auth.uid(), m.body, m.created_at, m.delivered_at, m.read_at,
             auth.uid() = any(m.hearted_by), p_friend = any(m.hearted_by),
             ws.id, ws.name, ws.started_at,
             (select count(distinct se.exercise_id)::int from public.session_exercises se
               join public.sets s on s.session_exercise_id = se.id and s.is_completed
               where se.session_id = ws.id),
             (select count(*)::int from public.session_exercises se
               join public.sets s on s.session_exercise_id = se.id and s.is_completed and s.set_type <> 'warmup'
               where se.session_id = ws.id),
             d.id, d.name, sp.name,
             (select count(*)::int from public.planned_exercises pe where pe.workout_day_id = d.id),
             m.body is null
      from public.messages m
      left join public.workout_sessions ws on ws.id = m.ref_session_id
      left join public.workout_days d on d.id = m.ref_day_id
      left join public.training_splits sp on sp.id = d.split_id
      where (m.sender = auth.uid() and m.recipient = p_friend) or (m.sender = p_friend and m.recipient = auth.uid())
      order by m.created_at desc
      limit least(greatest(p_limit, 1), 300)
    ) t order by t.created_at;
end $$;
revoke all on function public.get_chat_v4(uuid, int) from public, anon;
grant execute on function public.get_chat_v4(uuid, int) to authenticated;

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
    coalesce(last.body,
      case when last.ref_session_id is not null then 'Shared a workout'
           when last.ref_day_id is not null then 'Shared a plan day' end),
    last.created_at, last.sender = auth.uid(),
    (select count(*)::int from public.messages m
      where m.recipient = auth.uid() and m.sender = p.other_id and m.read_at is null)
  from people p
  join auth.users u on u.id = p.other_id
  left join public.profiles pr on pr.id = p.other_id
  left join lateral (
    select m.body, m.created_at, m.sender, m.ref_session_id, m.ref_day_id from public.messages m
    where (m.sender = auth.uid() and m.recipient = p.other_id) or (m.sender = p.other_id and m.recipient = auth.uid())
    order by m.created_at desc limit 1
  ) last on true
  order by last.created_at desc nulls last, 2
$$;
