-- How many simulated clients train at the same moment (martyn, 2027-01-01), after the three seed files.
-- Believable for 95 people: busy before work and after work, quiet mid-morning, mid-afternoon and late.
-- Still one workout per person per day, and at least two training while martyn looks, 6 am to midnight.
begin;
select pg_advisory_xact_lock(hashtext('sim.tick'));

-- Everyone keeps their place in the day (early people stay early), but the usual times now follow the
-- hours a gym is busy. Shares of the day's workouts that start in each hour.
with hours (weekend, h, share) as (values
  (false, 5, 5), (false, 6, 11), (false, 7, 9), (false, 8, 5), (false, 9, 5), (false, 10, 4), (false, 11, 4), (false, 12, 7), (false, 13, 4),
  (false, 14, 3), (false, 15, 5), (false, 16, 9), (false, 17, 11), (false, 18, 8), (false, 19, 6), (false, 20, 3), (false, 21, 1),
  (true, 7, 7), (true, 8, 13), (true, 9, 16), (true, 10, 15), (true, 11, 11), (true, 12, 8), (true, 13, 6), (true, 14, 5), (true, 15, 6),
  (true, 16, 6), (true, 17, 4), (true, 18, 3)
), slots as (
  select weekend, h, share, sum(share) over (partition by weekend order by h) - share as lo, sum(share) over (partition by weekend) as total from hours
), ranked as (
  select user_id, weekend, (row_number() over (partition by weekend order by t, random()) - 0.5) / count(*) over (partition by weekend) as q
  from (select user_id, false as weekend, weekday_time as t from sim.people union all select user_id, true, weekend_time from sim.people) x
), picked as (
  select r.user_id, r.weekend, make_time(s.h, least(59, floor((r.q * s.total - s.lo) / s.share * 60))::int, 0) as t
  from ranked r join slots s on s.weekend = r.weekend and r.q * s.total >= s.lo and r.q * s.total < s.lo + s.share
)
update sim.people p set weekday_time = a.t, weekend_time = b.t
from picked a, picked b where a.user_id = p.user_id and not a.weekend and b.user_id = p.user_id and b.weekend;

do $$
declare
  f text;
  r record;
begin
  for r in select * from (values
    -- Workouts take about an hour instead of 45 minutes: a bit more rest, and more time between exercises.
    ('sim.start_workout(uuid, timestamptz)', 'v_t := v_t + make_interval(secs => 45 + random() * 105);', 'v_t := v_t + make_interval(secs => 90 + random() * 180);'),
    ('sim.start_workout(uuid, timestamptz)', 'v_rest := p.rest_min / 2.4 *', 'v_rest := p.rest_min / 2.0 *'),
    -- The fewest people training while he looks: 2, and 3 or 4 in the busy hours.
    ('sim.ensure_live(timestamptz)', 'when v_used < v_pace then 2 when',
      'when v_used < v_pace then case when extract(isodow from v_local) >= 6 then case when extract(hour from v_local) between 8 and 11 then 4 else 2 end when extract(hour from v_local) in (16, 17, 18) then 4 when extract(hour from v_local) in (6, 7, 12, 19) then 3 else 2 end when'),
    ('sim.ensure_live(timestamptz)', 'for i in 1 .. 4 loop', 'for i in 1 .. 5 loop'),
    -- Take someone who isn't due today before someone who is due this evening.
    ('sim.ensure_live(timestamptz)', 'a.started as today,', 'a.started as today, a.start_at is not null as later,'),
    ('sim.ensure_live(timestamptz)', 'when c.recent < 6 then 2 else 3 end,', 'when c.recent < 6 then 2 else 3 end, c.later,')
  ) v(fn, old, new) loop
    f := pg_get_functiondef(r.fn::regprocedure);
    if (length(f) - length(replace(f, r.old, ''))) <> length(r.old) then raise exception '% has changed: %', r.fn, r.old; end if;
    execute replace(f, r.old, r.new);
  end loop;
end $$;

commit;
