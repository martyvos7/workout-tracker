-- Only clients send read receipts (martyn, 2026-12-22). A client no longer learns that their trainer
-- has read a message: it stays at "Delivered". Trainers still see when a client has read theirs, and
-- read_at is still stored for both, because unread counts depend on it.
create or replace function public.get_chat_v4(p_friend uuid, p_limit int default 100)
returns table (
  id uuid, mine boolean, body text, created_at timestamptz, delivered_at timestamptz, read_at timestamptz,
  hearted_by_me boolean, hearted_by_them boolean,
  ref_session_id uuid, ref_name text, ref_started_at timestamptz, ref_exercise_count int, ref_set_count int,
  ref_day_id uuid, ref_day_name text, ref_split_name text, ref_day_exercise_count int,
  had_ref boolean
)
language plpgsql volatile security definer set search_path = '' as $$
declare
  -- The caller is the client in this chat, so the other person is their trainer.
  v_with_trainer boolean := exists (select 1 from public.trainer_clients tc
    where tc.trainer_id = p_friend and tc.client_id = auth.uid());
begin
  if not public._can_message(auth.uid(), p_friend) then return; end if;
  update public.messages m set delivered_at = now()
  where m.recipient = auth.uid() and m.sender = p_friend and m.delivered_at is null;
  return query
    select * from (
      select m.id, m.sender = auth.uid(), m.body, m.created_at, m.delivered_at,
             case when m.sender = auth.uid() and v_with_trainer then null else m.read_at end,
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

-- Older versions, still callable by phones on an old copy of the app: same rows, fewer columns.
create or replace function public.get_chat_v3(p_friend uuid, p_limit int default 100)
returns table (
  id uuid, mine boolean, body text, created_at timestamptz, delivered_at timestamptz, read_at timestamptz,
  hearted_by_me boolean, hearted_by_them boolean,
  ref_session_id uuid, ref_name text, ref_started_at timestamptz, ref_exercise_count int, ref_set_count int
)
language sql volatile security definer set search_path = '' as $$
  select c.id, c.mine, c.body, c.created_at, c.delivered_at, c.read_at, c.hearted_by_me, c.hearted_by_them,
         c.ref_session_id, c.ref_name, c.ref_started_at, c.ref_exercise_count, c.ref_set_count
  from public.get_chat_v4(p_friend, p_limit) c order by c.created_at
$$;

create or replace function public.get_chat_v2(p_friend uuid, p_limit int default 100)
returns table (id uuid, mine boolean, body text, created_at timestamptz, delivered_at timestamptz, read_at timestamptz, hearted_by_me boolean, hearted_by_them boolean)
language sql volatile security definer set search_path = '' as $$
  select c.id, c.mine, c.body, c.created_at, c.delivered_at, c.read_at, c.hearted_by_me, c.hearted_by_them
  from public.get_chat_v4(p_friend, p_limit) c order by c.created_at
$$;

create or replace function public.get_chat(p_friend uuid, p_limit int default 100)
returns table (id uuid, mine boolean, body text, created_at timestamptz, read_at timestamptz, hearted_by_me boolean, hearted_by_them boolean)
language sql volatile security definer set search_path = '' as $$
  select c.id, c.mine, c.body, c.created_at, c.read_at, c.hearted_by_me, c.hearted_by_them
  from public.get_chat_v4(p_friend, p_limit) c order by c.created_at
$$;

-- The app only reads messages through the functions above; reading the table directly would show read_at.
revoke select on public.messages from authenticated, anon;
