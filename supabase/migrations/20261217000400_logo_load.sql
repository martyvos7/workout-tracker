-- martyn-only switch: show "LOAD" instead of "SCARSPLIT" in the logo (only honoured for usernames martyn and demo).
alter table public.profiles add column if not exists logo_load boolean not null default false;
