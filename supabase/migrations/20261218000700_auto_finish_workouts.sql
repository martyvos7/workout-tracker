-- Auto-finish workouts left open: 3 hours after the last logged set (or after the start if
-- nothing was logged, in which case the empty workout is abandoned instead). Runs every 15 min.
-- The app does the same check when it opens, so it also works offline.
create extension if not exists pg_cron;

create or replace function public.auto_finish_stale_workouts()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with stale as (
    select ws.id,
           (select max(s.completed_at) from public.sets s join public.session_exercises se on se.id = s.session_exercise_id
             where se.session_id = ws.id and s.is_completed) as last_set
    from public.workout_sessions ws
    where ws.status = 'in_progress'
  ), due as (
    select id, last_set from stale
    where coalesce(last_set, (select started_at from public.workout_sessions w where w.id = stale.id)) < now() - interval '3 hours'
  ), se_upd as (
    update public.session_exercises se
    set status = case when exists (select 1 from public.sets s where s.session_exercise_id = se.id and s.is_completed) then 'done' else 'skipped' end
    from due where se.session_id = due.id and se.status = 'pending' and due.last_set is not null
    returning se.id
  ), ws_upd as (
    update public.workout_sessions ws
    set status = case when due.last_set is null then 'abandoned' else 'completed' end,
        completed_at = coalesce(due.last_set, ws.started_at)
    from due where ws.id = due.id
    returning ws.id
  )
  select count(*) into n from ws_upd;
  return n;
end $$;
revoke all on function public.auto_finish_stale_workouts() from public, anon, authenticated;

select cron.schedule('auto-finish-workouts', '*/15 * * * *', $$select public.auto_finish_stale_workouts()$$);
