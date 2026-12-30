-- A trainer can change the score of a client's finished workout (martyn). The trainer's number is
-- kept apart from the calculated one, so the app can keep recalculating and the trainer can undo it.
create table public.trainer_workout_scores (
  session_id uuid primary key references public.workout_sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  trainer_id uuid references auth.users (id) on delete set null,
  score smallint not null check (score between 0 and 100),
  updated_at timestamptz not null default now()
);
create index trainer_workout_scores_user_idx on public.trainer_workout_scores (user_id);
create index trainer_workout_scores_trainer_idx on public.trainer_workout_scores (trainer_id);
alter table public.trainer_workout_scores enable row level security;
revoke all on public.trainer_workout_scores from anon, authenticated;
grant select on public.trainer_workout_scores to authenticated;
create policy "trainer_workout_scores: read own or client" on public.trainer_workout_scores for select to authenticated
  using (user_id = (select auth.uid()) or user_id in (select public.my_client_ids()));

-- The only way to write one. A null score goes back to the calculated score.
create or replace function public.trainer_set_workout_score(p_session uuid, p_score int) returns void
language plpgsql security definer set search_path = '' as $$
declare v_client uuid;
begin
  select ws.user_id into v_client from public.workout_sessions ws
  where ws.id = p_session and ws.status = 'completed' and ws.user_id in (select public.my_client_ids());
  if v_client is null then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if p_score is null then
    delete from public.trainer_workout_scores where session_id = p_session;
    return;
  end if;
  if p_score not between 0 and 100 then raise exception 'Invalid scores.' using errcode = '22023'; end if;
  insert into public.trainer_workout_scores (session_id, user_id, trainer_id, score)
  values (p_session, v_client, auth.uid(), p_score)
  on conflict (session_id) do update set score = excluded.score, trainer_id = excluded.trainer_id, updated_at = now();
end $$;
revoke all on function public.trainer_set_workout_score(uuid, int) from public, anon;
grant execute on function public.trainer_set_workout_score(uuid, int) to authenticated;

-- Friends see the trainer's score where there is one. Same rules as before otherwise.
create or replace function public.friend_workout_scores(p_friend uuid, p_limit int default 30)
returns table (session_id uuid, score smallint)
language sql stable security definer set search_path = '' as $$
  select ws.id, coalesce(t.score, w.score)
  from public.workout_sessions ws
  join public.profiles p on p.id = ws.user_id and p.show_ratings
  left join public.workout_scores w on w.session_id = ws.id
  left join public.trainer_workout_scores t on t.session_id = ws.id
  where ws.user_id = p_friend and ws.status = 'completed' and public._are_friends(auth.uid(), p_friend)
    and coalesce(t.score, w.score) is not null
  order by ws.started_at desc
  limit least(greatest(coalesce(p_limit, 30), 1), 100)
$$;
