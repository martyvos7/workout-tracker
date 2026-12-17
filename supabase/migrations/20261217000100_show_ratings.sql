-- Workout ratings in History are opt-in (martyn: off by default).
alter table public.profiles add column if not exists show_ratings boolean not null default false;
