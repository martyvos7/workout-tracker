-- Profile: body model gender for the muscle heat map, and a profile picture.
-- The picture is a small JPEG data URL resized on the device (no storage bucket needed).
alter table public.profiles
  add column if not exists gender text check (gender in ('male', 'female')),
  add column if not exists avatar_url text check (avatar_url is null or (avatar_url like 'data:image/%' and length(avatar_url) <= 400000));
