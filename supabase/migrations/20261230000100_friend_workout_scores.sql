-- Friends see each other's workout scores (martyn). A score is the 0-100 workout rating from
-- src/lib/rating.ts. The owner's app rates its own workouts and posts one number per workout;
-- friends read only that number, never the weights behind it. martyn chose: only people with
-- Workout ratings switched on (profiles.show_ratings) share scores; switching it off hides them.
create table public.workout_scores (
  session_id uuid primary key references public.workout_sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  score smallint not null check (score between 0 and 100),
  updated_at timestamptz not null default now()
);
create index workout_scores_user_idx on public.workout_scores (user_id);
alter table public.workout_scores enable row level security;
revoke all on public.workout_scores from anon, authenticated;
grant select on public.workout_scores to authenticated;
create policy "workout_scores: read own" on public.workout_scores for select to authenticated
  using (user_id = (select auth.uid()));

-- p_scores: [{"id": "<my session>", "score": 78}, ...]; a null score clears it (no longer rated).
create or replace function public.submit_workout_scores(p_scores jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if jsonb_typeof(p_scores) is distinct from 'array' or jsonb_array_length(p_scores) > 500 then
    raise exception 'Invalid scores.' using errcode = '22023';
  end if;
  delete from public.workout_scores w
  using jsonb_array_elements(p_scores) e
  where w.session_id = (e->>'id')::uuid and w.user_id = me and e->>'score' is null;
  insert into public.workout_scores (session_id, user_id, score)
  select distinct on (ws.id) ws.id, me, greatest(0, least(100, round((e->>'score')::numeric)))::smallint
  from jsonb_array_elements(p_scores) e
  join public.workout_sessions ws on ws.id = (e->>'id')::uuid and ws.user_id = me and ws.status = 'completed'
  where e->>'score' is not null
  on conflict (session_id) do update set score = excluded.score, updated_at = now()
  where public.workout_scores.score is distinct from excluded.score;
end $$;

-- An accepted friend's scores, newest workouts first. Empty while their ratings are off.
create or replace function public.friend_workout_scores(p_friend uuid, p_limit int default 30)
returns table (session_id uuid, score smallint)
language sql stable security definer set search_path = '' as $$
  select w.session_id, w.score
  from public.workout_scores w
  join public.workout_sessions ws on ws.id = w.session_id and ws.status = 'completed'
  join public.profiles p on p.id = w.user_id and p.show_ratings
  where w.user_id = p_friend and public._are_friends(auth.uid(), p_friend)
  order by ws.started_at desc
  limit least(greatest(coalesce(p_limit, 30), 1), 100)
$$;

revoke all on function public.submit_workout_scores(jsonb), public.friend_workout_scores(uuid, int) from public, anon;
grant execute on function public.submit_workout_scores(jsonb), public.friend_workout_scores(uuid, int) to authenticated;
