-- Videos in the trainer <-> client chat, normal or view once (martyn, 2026-12-31). Builds on 20261228000100_chat_photos.sql.
--
-- Files live in the private 'chat-videos' bucket at '<sender>/<recipient>/<uuid>.mp4|mov|webm'.
-- A normal video is a photo message (its first frame, in 'chat-photos') plus the video, so older copies of the
-- app still show the picture.
-- A view-once video is too big to hand over from a table like a view-once photo. Instead the recipient can
-- only reach the file for ten minutes after open_once_video(), and their phone deletes it once it has it.
-- photo_once, photo_opened_at etc. are used for view-once videos too.
alter table public.messages
  add column if not exists video_path text,
  add column if not exists video_seconds int,
  add column if not exists photo_opened_key uuid;
alter table public.messages drop constraint if exists messages_video;
alter table public.messages add constraint messages_video check (
  (video_path is null) = (video_seconds is null)
  and (video_seconds is null or video_seconds between 1 and 600)
  and (video_path is null or photo_once or photo_path is not null)
);
-- One message per upload, so a retried send can't post it twice.
create unique index if not exists messages_video_path on public.messages (video_path) where video_path is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-videos', 'chat-videos', false, 52428800, array['video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- What the caller may do with a video file: 'unsent' (their own upload, not a message yet), 'sent',
-- 'opened' (view once, opened less than ten minutes ago), 'used' (view once, longer ago), 'waiting' (view once, unopened).
create or replace function public.chat_video_state(p_path text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when not m.photo_once then 'sent'
                when m.photo_opened_at is null then 'waiting'
                when m.photo_opened_at > now() - interval '10 minutes' then 'opened'
                else 'used' end
    from public.messages m where m.video_path = p_path and auth.uid() in (m.sender, m.recipient)
  ), 'unsent')
$$;
revoke all on function public.chat_video_state(text) from public, anon;
grant execute on function public.chat_video_state(text) to authenticated;

create policy "chat-videos: sender uploads" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (storage.foldername(name))[2] in (select public.my_chat_partners())
  );
create policy "chat-videos: both sides watch" on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-videos'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or ((storage.foldername(name))[2] = (select auth.uid())::text and (storage.foldername(name))[1] in (select public.my_chat_partners())
          and public.chat_video_state(name) in ('sent', 'opened'))
    )
  );
-- Normal sent videos stay. The sender can remove what was never sent and what was used up; the recipient
-- removes a view-once video right after getting it.
create policy "chat-videos: delete unsent and used" on storage.objects for delete to authenticated
  using (
    bucket_id = 'chat-videos'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text and public.chat_video_state(name) in ('unsent', 'used'))
      or ((storage.foldername(name))[2] = (select auth.uid())::text and public.chat_video_state(name) = 'opened')
    )
  );

-- Checks shared by both kinds. Returns the message if this upload was already sent (the phone lost the answer).
create or replace function public._check_chat_video(p_to uuid, p_path text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_id uuid;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if not public._can_message(me, p_to) then raise exception 'You can only message your trainer or your clients.' using errcode = '42501'; end if;
  if p_path is null or p_path !~ ('^' || me::text || '/' || p_to::text || '/[0-9a-f-]{36}\.(mp4|mov|webm)$') then
    raise exception 'That video can''t be sent.' using errcode = '22023';
  end if;
  select m.id into v_id from public.messages m where m.video_path = p_path;
  if v_id is not null then return v_id; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'chat-videos' and o.name = p_path) then
    raise exception 'That video can''t be sent.' using errcode = '22023';
  end if;
  if (select count(*) from public.messages m where m.sender = me and not m.bulk and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Slow down a little.' using errcode = '53400';
  end if;
  return null;
end $$;
revoke all on function public._check_chat_video(uuid, text) from public, anon, authenticated;

create or replace function public.send_video_message(p_to uuid, p_path text, p_seconds int, p_poster text, p_w int, p_h int, p_body text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_id uuid := public._check_chat_video(p_to, p_path);
begin
  if v_id is not null then return v_id; end if;
  if p_poster is null or p_poster !~ ('^' || me::text || '/' || p_to::text || '/[0-9a-f-]{36}\.jpg$')
     or not exists (select 1 from storage.objects o where o.bucket_id = 'chat-photos' and o.name = p_poster) then
    raise exception 'That video can''t be sent.' using errcode = '22023';
  end if;
  insert into public.messages (sender, recipient, body, photo_path, photo_w, photo_h, video_path, video_seconds)
  values (me, p_to, nullif(left(trim(p_body), 1000), ''), p_poster, p_w, p_h, p_path, least(greatest(coalesce(p_seconds, 1), 1), 600))
  on conflict (video_path) where video_path is not null do nothing
  returning id into v_id;
  if v_id is null then select m.id into v_id from public.messages m where m.video_path = p_path; end if;
  return v_id;
end $$;
revoke all on function public.send_video_message(uuid, text, int, text, int, int, text) from public, anon;
grant execute on function public.send_video_message(uuid, text, int, text, int, int, text) to authenticated;

create or replace function public.send_once_video(p_to uuid, p_path text, p_seconds int, p_w int, p_h int, p_body text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_id uuid := public._check_chat_video(p_to, p_path);
begin
  if v_id is not null then return v_id; end if;
  if (select count(*) from public.messages m where m.sender = me and m.recipient = p_to and m.photo_once and m.video_path is not null and m.photo_opened_at is null) >= 10 then
    raise exception 'Too many unopened view-once videos in this chat.' using errcode = '53400';
  end if;
  insert into public.messages (sender, recipient, body, photo_once, photo_w, photo_h, video_path, video_seconds)
  values (me, p_to, nullif(left(trim(p_body), 1000), ''), true, p_w, p_h, p_path, least(greatest(coalesce(p_seconds, 1), 1), 600))
  on conflict (video_path) where video_path is not null do nothing
  returning id into v_id;
  if v_id is null then select m.id into v_id from public.messages m where m.video_path = p_path; end if;
  return v_id;
end $$;
revoke all on function public.send_once_video(uuid, text, int, int, int, text) from public, anon;
grant execute on function public.send_once_video(uuid, text, int, int, int, text) to authenticated;

-- Uses the video up and says where the file is. The same viewing (same p_key) can ask again for ten minutes,
-- in case the download breaks off; a second viewing can't.
create or replace function public.open_once_video(p_id uuid, p_key uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); m public.messages;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  select * into m from public.messages x where x.id = p_id and x.recipient = me and x.photo_once and x.video_path is not null for update;
  if m.id is null or p_key is null or not public._can_message(me, m.sender) then
    raise exception 'That video can''t be opened.' using errcode = '42501';
  end if;
  if m.photo_opened_at is null then
    update public.messages x set photo_opened_at = now(), photo_opened_key = p_key where x.id = p_id;
  elsif m.photo_opened_key is distinct from p_key or m.photo_opened_at < now() - interval '10 minutes' then
    raise exception 'This video was already opened.' using errcode = '22023';
  end if;
  return m.video_path;
end $$;
revoke all on function public.open_once_video(uuid, uuid) from public, anon;
grant execute on function public.open_once_video(uuid, uuid) to authenticated;

-- Files the recipient's phone didn't get to delete, for the sender's phone to delete. Nobody can open them any
-- more. A client's own wait a week, so this doesn't show them when their trainer opened one.
create or replace function public.used_once_videos() returns setof text
language sql stable security definer set search_path = '' as $$
  select m.video_path from public.messages m
  join storage.objects o on o.bucket_id = 'chat-videos' and o.name = m.video_path
  where m.sender = auth.uid() and m.photo_once
    and m.photo_opened_at < now() - case when exists (select 1 from public.trainer_clients tc where tc.trainer_id = auth.uid() and tc.client_id = m.recipient)
                                         then interval '10 minutes' else interval '7 days' end
$$;
revoke all on function public.used_once_videos() from public, anon;
grant execute on function public.used_once_videos() to authenticated;

-- v6 plus videos. A view-once video never shows its path here, only that it is a video.
create or replace function public.get_chat_v7(p_friend uuid, p_limit int default 100)
returns table (
  id uuid, mine boolean, body text, created_at timestamptz, delivered_at timestamptz, read_at timestamptz,
  hearted_by_me boolean, hearted_by_them boolean,
  ref_session_id uuid, ref_name text, ref_started_at timestamptz, ref_exercise_count int, ref_set_count int,
  ref_day_id uuid, ref_day_name text, ref_split_name text, ref_day_exercise_count int,
  had_ref boolean, voice_path text, voice_seconds int,
  photo_path text, photo_once boolean, photo_w int, photo_h int, photo_opened boolean,
  video_path text, video_seconds int
)
language sql volatile security definer set search_path = '' as $$
  select c.*, case when not m.photo_once then m.video_path end, m.video_seconds
  from public.get_chat_v6(p_friend, p_limit) c
  join public.messages m on m.id = c.id
  order by c.created_at
$$;
revoke all on function public.get_chat_v7(uuid, int) from public, anon;
grant execute on function public.get_chat_v7(uuid, int) to authenticated;

-- Inbox preview for videos. Same as before otherwise.
create or replace function public.chat_threads()
returns table (
  other_id uuid, username text, avatar_url text, role text,
  last_body text, last_at timestamptz, last_mine boolean, unread int
)
language sql stable security definer set search_path = '' as $$
  with people as (
    select tc.client_id as other_id, 'client'::text as role from public.trainer_clients tc where tc.trainer_id = auth.uid()
    union all
    select tc.trainer_id, 'trainer' from public.trainer_clients tc where tc.client_id = auth.uid()
  ),
  waiting as (
    select m.sender, count(*)::int as n from public.messages m
    where m.recipient = auth.uid() and m.read_at is null
    group by m.sender
  )
  select p.other_id,
    coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)),
    pr.avatar_url, p.role,
    coalesce(last.body,
      case when last.voice_path is not null then 'Voice message'
           when last.photo_once and last.video_path is not null then 'View-once video'
           when last.photo_once then 'View-once photo'
           when last.video_path is not null then 'Video'
           when last.photo_path is not null then 'Photo'
           when last.ref_session_id is not null then 'Shared a workout'
           when last.ref_day_id is not null then 'Shared a plan day' end),
    last.created_at, last.sender = auth.uid(),
    coalesce(w.n, 0)
  from people p
  join auth.users u on u.id = p.other_id
  left join public.profiles pr on pr.id = p.other_id
  left join waiting w on w.sender = p.other_id
  left join lateral (
    select m.body, m.created_at, m.sender, m.ref_session_id, m.ref_day_id, m.voice_path, m.photo_path, m.photo_once, m.video_path from public.messages m
    -- Written like the index messages_pair_idx, so it goes straight to the newest message of the pair.
    where least(m.sender, m.recipient) = least(auth.uid(), p.other_id)
      and greatest(m.sender, m.recipient) = greatest(auth.uid(), p.other_id)
    order by m.created_at desc limit 1
  ) last on true
  order by last.created_at desc nulls last, 2
$$;
