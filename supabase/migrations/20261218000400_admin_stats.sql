-- App admins (martyn). No RLS policies: only security-definer functions read it.
create table if not exists public.app_admins (user_id uuid primary key references auth.users (id) on delete cascade);
alter table public.app_admins enable row level security;
insert into public.app_admins (user_id)
  select id from auth.users where email = 'martyn@users.workout-tracker.invalid'
  on conflict do nothing;

create or replace function public.is_app_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid())
$$;

-- App-wide usage numbers for admins. Aggregates only: no one's workouts, weights or messages.
create or replace function public.admin_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb;
begin
  if not exists (select 1 from public.app_admins where user_id = auth.uid()) then
    raise exception 'not allowed';
  end if;
  with
    act as (
      select user_id, started_at as at from public.workout_sessions
      union all select sender, created_at from public.messages
    ),
    days as (select generate_series((now() at time zone 'Australia/Melbourne')::date - 29, (now() at time zone 'Australia/Melbourne')::date, interval '1 day')::date as d)
  select jsonb_build_object(
    'accounts', (select count(*) from auth.users),
    'new_today', (select count(*) from auth.users where created_at > date_trunc('day', now() at time zone 'Australia/Melbourne') at time zone 'Australia/Melbourne'),
    'new_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'active_1d', (select count(distinct user_id) from act where at > now() - interval '1 day'),
    'active_7d', (select count(distinct user_id) from act where at > now() - interval '7 days'),
    'active_30d', (select count(distinct user_id) from act where at > now() - interval '30 days'),
    'workouts_total', (select count(*) from public.workout_sessions where status = 'completed'),
    'workouts_7d', (select count(*) from public.workout_sessions where status = 'completed' and started_at > now() - interval '7 days'),
    'live_now', (select count(*) from public.workout_sessions where status = 'in_progress' and started_at > now() - interval '6 hours'),
    'sets_7d', (select count(*) from public.sets where is_completed and completed_at > now() - interval '7 days'),
    'friendships', (select count(*) from public.friendships where status = 'accepted'),
    'messages_7d', (select count(*) from public.messages where created_at > now() - interval '7 days'),
    'features', jsonb_build_object(
      'friends', (select count(distinct u) from public.friendships f, lateral (values (f.requester), (f.addressee)) v(u) where f.status = 'accepted'),
      'chat', (select count(distinct sender) from public.messages),
      'cardio', (select count(distinct s.user_id) from public.sets s where s.is_completed and s.duration_sec > 0),
      'warmups', (select count(distinct s.user_id) from public.sets s where s.is_completed and s.set_type = 'warmup'),
      'ratings', (select count(*) from public.profiles where show_ratings),
      'photo', (select count(*) from public.profiles where avatar_url is not null),
      'female', (select count(*) from public.profiles where gender = 'female'),
      'male', (select count(*) from public.profiles where gender = 'male')
    ),
    'signups_30d', (select jsonb_agg(jsonb_build_object('d', d, 'n', (select count(*) from auth.users u where (u.created_at at time zone 'Australia/Melbourne')::date = d)) order by d) from days),
    'workouts_30d', (select jsonb_agg(jsonb_build_object('d', d, 'n', (select count(*) from public.workout_sessions w where w.status = 'completed' and (w.started_at at time zone 'Australia/Melbourne')::date = d)) order by d) from days),
    'top_exercises', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'n', n) order by n desc), '[]'::jsonb) from (
      select e.name, count(*) n from public.session_exercises se join public.exercises e on e.id = se.exercise_id
      where se.status = 'done' and e.user_id is null group by e.name order by n desc limit 8) t)
  ) into r;
  return r;
end $$;

revoke all on function public.is_app_admin() from public, anon;
revoke all on function public.admin_stats() from public, anon;
grant execute on function public.is_app_admin() to authenticated;
grant execute on function public.admin_stats() to authenticated;
