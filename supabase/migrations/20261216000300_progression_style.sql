-- How hard the recommendation engine pushes: conservative | standard | push.
alter table public.profiles
  add column if not exists progression_style text not null default 'push'
  check (progression_style in ('conservative', 'standard', 'push'));
