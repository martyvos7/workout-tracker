-- Settings switch for warm-up suggestions on compound lifts (on by default).
alter table public.profiles add column if not exists show_warmups boolean not null default true;
