-- Daily challenges between friends (martyn): challenge a friend for a day, best workout score wins.
-- The score is the workout rating (0-100: hitting your targets + beating your last time), so it's
-- fair across strength levels and never reveals weights. The app rates its own workouts and posts
-- one number per day; friends only ever see that number for accepted challenges.

create table public.daily_scores (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  score smallint not null check (score between 0 and 100),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.daily_scores enable row level security;
create policy "daily_scores: read own" on public.daily_scores for select to authenticated
  using (user_id = (select auth.uid()));

create table public.challenges (
  id uuid primary key default gen_random_uuid(),
  challenger uuid not null references auth.users (id) on delete cascade,
  opponent uuid not null references auth.users (id) on delete cascade,
  day date not null,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (challenger <> opponent)
);
create unique index challenges_pair_day_idx on public.challenges (least(challenger, opponent), greatest(challenger, opponent), day);
create index challenges_opponent_idx on public.challenges (opponent, day);
alter table public.challenges enable row level security;
create policy "challenges: read own" on public.challenges for select to authenticated
  using ((select auth.uid()) in (challenger, opponent));

create or replace function public._are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.friendships f where f.status = 'accepted'
    and least(f.requester, f.addressee) = least(a, b) and greatest(f.requester, f.addressee) = greatest(a, b))
$$;
revoke all on function public._are_friends(uuid, uuid) from public, anon, authenticated;

-- p_scores: [{"day":"2026-12-18","score":78}, ...] for recent days (the app's local dates).
create or replace function public.submit_daily_scores(p_scores jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Not signed in.'; end if;
  insert into public.daily_scores (user_id, day, score)
  select me, (e->>'day')::date, greatest(0, least(100, round((e->>'score')::numeric)))::smallint
  from jsonb_array_elements(coalesce(p_scores, '[]'::jsonb)) e
  where (e->>'day')::date between current_date - 14 and current_date + 1
  on conflict (user_id, day) do update set score = excluded.score, updated_at = now()
  where public.daily_scores.score is distinct from excluded.score;
end $$;

-- Returns 'sent' | 'accepted' (they had already challenged you) | 'already'.
create or replace function public.send_challenge(p_friend uuid, p_day date) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); existing public.challenges;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if not public._are_friends(me, p_friend) then raise exception 'You can only challenge friends.' using errcode = '42501'; end if;
  if p_day not between current_date - 1 and current_date + 1 then raise exception 'Challenges are for today.' using errcode = '22023'; end if;
  select * into existing from public.challenges c
  where least(c.challenger, c.opponent) = least(me, p_friend) and greatest(c.challenger, c.opponent) = greatest(me, p_friend) and c.day = p_day;
  if found then
    if existing.status = 'pending' and existing.opponent = me then
      update public.challenges set status = 'accepted', responded_at = now() where id = existing.id;
      return 'accepted';
    end if;
    return 'already';
  end if;
  insert into public.challenges (challenger, opponent, day) values (me, p_friend, p_day);
  return 'sent';
end $$;

create or replace function public.respond_challenge(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_accept then
    update public.challenges set status = 'accepted', responded_at = now()
    where id = p_id and opponent = auth.uid() and status = 'pending';
  else
    delete from public.challenges where id = p_id and opponent = auth.uid() and status = 'pending';
  end if;
  if not found then raise exception 'Challenge not found.' using errcode = 'P0002'; end if;
end $$;

-- Cancel a challenge I sent that hasn't been accepted.
create or replace function public.cancel_challenge(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.challenges where id = p_id and challenger = auth.uid() and status = 'pending';
end $$;

-- My challenges from the last p_days days. Their score only for accepted challenges with a friend.
create or replace function public.list_challenges(p_days integer default 30)
returns table (id uuid, friend_id uuid, username text, day date, status text, direction text, my_score smallint, their_score smallint)
language sql stable security definer set search_path = '' as $$
  select c.id,
         f.fid,
         public._username(f.fid),
         c.day,
         c.status,
         case when c.challenger = auth.uid() then 'outgoing' else 'incoming' end,
         (select s.score from public.daily_scores s where s.user_id = auth.uid() and s.day = c.day),
         case when c.status = 'accepted' and public._are_friends(auth.uid(), f.fid)
              then (select s.score from public.daily_scores s where s.user_id = f.fid and s.day = c.day) end
  from public.challenges c
  cross join lateral (select case when c.challenger = auth.uid() then c.opponent else c.challenger end as fid) f
  where auth.uid() in (c.challenger, c.opponent)
    and c.day >= current_date - greatest(1, least(coalesce(p_days, 30), 365))
  order by c.day desc, c.created_at desc
$$;

revoke all on function public.submit_daily_scores(jsonb), public.send_challenge(uuid, date), public.respond_challenge(uuid, boolean),
  public.cancel_challenge(uuid), public.list_challenges(integer) from public, anon;
grant execute on function public.submit_daily_scores(jsonb), public.send_challenge(uuid, date), public.respond_challenge(uuid, boolean),
  public.cancel_challenge(uuid), public.list_challenges(integer) to authenticated;
