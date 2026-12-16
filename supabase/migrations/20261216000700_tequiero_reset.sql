-- Lets the daily 'te quiero' popup be re-shown on demand (set to now()) without a deploy.
alter table public.profiles add column if not exists tequiero_reset_at timestamptz;
