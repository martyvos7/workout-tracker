-- App language, picked in Settings. Follows the account to every device.
alter table public.profiles add column if not exists language text not null default 'en'
  check (language in ('en', 'es', 'fr', 'de', 'pt', 'it'));
