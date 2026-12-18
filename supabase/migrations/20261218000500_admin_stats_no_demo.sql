-- App-wide usage numbers for admins. Aggregates only: no one's workouts, weights or messages.
-- The demo account is left out of every number.
create or replace function public.admin_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb;
  demo uuid := (select id from auth.users where email = 'demo@users.workout-tracker.invalid');
begin
  if not exists (select 1 from public.app_admins where user_id = auth.uid()) then
    raise exception 'not allowed';
  end if;
  with
    act as (
      select user_id, started_at as at from public.workout_sessions where user_id is distinct from demo
      union all select sender, created_at from public.messages where sender is distinct from demo
    ),
    u as (select id, created_at from auth.users where id is distinct from demo),
    ws as (select * from public.workout_sessions where user_id is distinct from demo),
    st as (select * from public.sets where user_id is distinct from demo),
    fr as (select * from public.friendships where demo is null or demo not in (requester, addressee)),
    ms as (select * from public.messages where demo is null or demo not in (sender, recipient)),
    pr as (select * from public.profiles where id is distinct from demo),
    days as (select generate_series((now() at time zone 'Australia/Melbourne')::date - 29, (now() at time zone 'Australia/Melbourne')::date, interval '1 day')::date as d)
  select jsonb_build_object(
    'accounts', (select count(*) from u),
    'new_today', (select count(*) from u where created_at > date_trunc('day', now() at time zone 'Australia/Melbourne') at time zone 'Australia/Melbourne'),
    'new_7d', (select count(*) from u where created_at > now() - interval '7 days'),
    'active_1d', (select count(distinct user_id) from act where at > now() - interval '1 day'),
    'active_7d', (select count(distinct user_id) from act where at > now() - interval '7 days'),
    'active_30d', (select count(distinct user_id) from act where at > now() - interval '30 days'),
    'workouts_total', (select count(*) from ws where status = 'completed'),
    'workouts_7d', (select count(*) from ws where status = 'completed' and started_at > now() - interval '7 days'),
    'live_now', (select count(*) from ws where status = 'in_progress' and started_at > now() - interval '6 hours'),
    'sets_7d', (select count(*) from st where is_completed and completed_at > now() - interval '7 days'),
    'friendships', (select count(*) from fr where status = 'accepted'),
    'messages_7d', (select count(*) from ms where created_at > now() - interval '7 days'),
    'features', jsonb_build_object(
      'friends', (select count(distinct v.uid) from fr f, lateral (values (f.requester), (f.addressee)) v(uid) where f.status = 'accepted'),
      'chat', (select count(distinct sender) from ms),
      'cardio', (select count(distinct s.user_id) from st s where s.is_completed and s.duration_sec > 0),
      'warmups', (select count(distinct s.user_id) from st s where s.is_completed and s.set_type = 'warmup'),
      'ratings', (select count(*) from pr where show_ratings),
      'photo', (select count(*) from pr where avatar_url is not null),
      'female', (select count(*) from pr where gender = 'female'),
      'male', (select count(*) from pr where gender = 'male')
    ),
    'signups_30d', (select jsonb_agg(jsonb_build_object('d', d, 'n', (select count(*) from u where (u.created_at at time zone 'Australia/Melbourne')::date = d)) order by d) from days),
    'workouts_30d', (select jsonb_agg(jsonb_build_object('d', d, 'n', (select count(*) from ws w where w.status = 'completed' and (w.started_at at time zone 'Australia/Melbourne')::date = d)) order by d) from days),
    'top_exercises', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'n', n) order by n desc), '[]'::jsonb) from (
      select e.name, count(*) n from public.session_exercises se join ws on ws.id = se.session_id join public.exercises e on e.id = se.exercise_id
      where se.status = 'done' and e.user_id is null group by e.name order by n desc limit 8) t)
  ) into r;
  return r;
end $$;

