-- Smart deload days: a workout can be marked as a deload (lighter recovery day), and the
-- Today suggestion can be switched off in Settings (on by default).
alter table public.workout_sessions add column if not exists is_deload boolean not null default false;
alter table public.profiles add column if not exists show_deload boolean not null default true;
-- Accepting a suggestion starts a deload week: every workout started before this time is a deload.
alter table public.profiles add column if not exists deload_until timestamptz;
