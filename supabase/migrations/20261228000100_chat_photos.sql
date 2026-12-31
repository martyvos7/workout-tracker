-- Photos in the trainer <-> client chat, normal or view once (martyn, 2026-12-28).
--
-- Normal photos live in the private 'chat-photos' bucket at '<sender>/<recipient>/<uuid>.jpg' and are shown
-- through expiring signed URLs, like voice messages.
--
-- View-once photos never get a URL, because a URL can be opened again. The picture sits in a table nobody
-- can read, open_once_photo() hands it to the recipient one time, and it is deleted right after.
alter table public.messages
  add column if not exists photo_path text,
  add column if not exists photo_once boolean not null default false,
  add column if not exists photo_w int,
  add column if not exists photo_h int,
  add column if not exists photo_opened_at timestamptz;
alter table public.messages drop constraint if exists messages_photo;
alter table public.messages add constraint messages_photo check (
  not (photo_once and photo_path is not null)
  and ((photo_path is not null or photo_once) = (photo_w is not null and photo_h is not null))
  and (photo_w is null or (photo_w between 1 and 10000 and photo_h between 1 and 10000))
);
-- One message per upload, so a retried send can't post it twice.
create unique index if not exists messages_photo_path on public.messages (photo_path) where photo_path is not null;

-- ---------------------------------------------------------------- normal photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-photos', 'chat-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.chat_photo_sent(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.messages m where m.photo_path = p_path and auth.uid() in (m.sender, m.recipient))
$$;
revoke all on function public.chat_photo_sent(text) from public, anon;
grant execute on function public.chat_photo_sent(text) to authenticated;

create policy "chat-photos: sender uploads" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (storage.foldername(name))[2] in (select public.my_chat_partners())
  );
create policy "chat-photos: both sides look" on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-photos'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text and (storage.foldername(name))[2] in (select public.my_chat_partners()))
      or ((storage.foldername(name))[2] = (select auth.uid())::text and (storage.foldername(name))[1] in (select public.my_chat_partners())
          and public.chat_photo_sent(name))
    )
  );
-- Only photos that were never sent can be cleaned up; sent messages stay.
create policy "chat-photos: sender deletes unsent" on storage.objects for delete to authenticated
  using (
    bucket_id = 'chat-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not public.chat_photo_sent(name)
  );

create or replace function public.send_photo_message(p_to uuid, p_path text, p_w int, p_h int, p_body text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_id uuid;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if not public._can_message(me, p_to) then raise exception 'You can only message your trainer or your clients.' using errcode = '42501'; end if;
  if p_path is null or p_path !~ ('^' || me::text || '/' || p_to::text || '/[0-9a-f-]{36}\.jpg$')
     or not exists (select 1 from storage.objects o where o.bucket_id = 'chat-photos' and o.name = p_path) then
    raise exception 'That photo can''t be sent.' using errcode = '22023';
  end if;
  -- Already sent (the phone lost the answer and tried again).
  select m.id into v_id from public.messages m where m.photo_path = p_path;
  if v_id is not null then return v_id; end if;
  if (select count(*) from public.messages m where m.sender = me and not m.bulk and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Slow down a little.' using errcode = '53400';
  end if;
  insert into public.messages (sender, recipient, body, photo_path, photo_w, photo_h)
  values (me, p_to, nullif(left(trim(p_body), 1000), ''), p_path, p_w, p_h)
  on conflict (photo_path) where photo_path is not null do nothing
  returning id into v_id;
  if v_id is null then select m.id into v_id from public.messages m where m.photo_path = p_path; end if;
  return v_id;
end $$;
revoke all on function public.send_photo_message(uuid, text, int, int, text) from public, anon;
grant execute on function public.send_photo_message(uuid, text, int, int, text) to authenticated;

-- ---------------------------------------------------------------- view-once photos
create table if not exists public.chat_once_photos (
  message_id uuid primary key references public.messages (id) on delete cascade,
  data bytea not null,
  opened_key uuid,
  opened_at timestamptz
);
-- No policies and no grants: only the functions below reach it.
alter table public.chat_once_photos enable row level security;
revoke all on public.chat_once_photos from public, anon, authenticated;

-- p_id is made up by the phone, so sending again after a lost answer doesn't post it twice.
create or replace function public.send_once_photo(p_to uuid, p_id uuid, p_jpeg text, p_w int, p_h int, p_body text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_data bytea;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if not public._can_message(me, p_to) then raise exception 'You can only message your trainer or your clients.' using errcode = '42501'; end if;
  if p_id is null or length(coalesce(p_jpeg, '')) not between 4 and 2800000 then
    raise exception 'That photo can''t be sent.' using errcode = '22023';
  end if;
  if exists (select 1 from public.messages m where m.id = p_id and m.sender = me and m.recipient = p_to and m.photo_once) then return p_id; end if;
  begin
    v_data := decode(p_jpeg, 'base64');
  exception when others then
    raise exception 'That photo can''t be sent.' using errcode = '22023';
  end;
  if substring(v_data from 1 for 2) <> '\xffd8'::bytea then raise exception 'That photo can''t be sent.' using errcode = '22023'; end if;
  if (select count(*) from public.messages m where m.sender = me and not m.bulk and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Slow down a little.' using errcode = '53400';
  end if;
  -- Pictures nobody opens stay in the database, so there is a limit on how many can wait per chat.
  if (select count(*) from public.messages m join public.chat_once_photos o on o.message_id = m.id
      where m.sender = me and m.recipient = p_to and o.opened_at is null) >= 20 then
    raise exception 'Too many unopened view-once photos in this chat.' using errcode = '53400';
  end if;
  insert into public.messages (id, sender, recipient, body, photo_once, photo_w, photo_h)
  values (p_id, me, p_to, nullif(left(trim(p_body), 1000), ''), true, p_w, p_h);
  insert into public.chat_once_photos (message_id, data) values (p_id, v_data);
  return p_id;
end $$;
revoke all on function public.send_once_photo(uuid, uuid, text, int, int, text) from public, anon;
grant execute on function public.send_once_photo(uuid, uuid, text, int, int, text) to authenticated;

-- The picture as base64, one time. If the answer gets lost on the way, the same viewing (same p_key) can ask
-- again for two minutes; anyone else, or a second viewing, can't.
create or replace function public.open_once_photo(p_id uuid, p_key uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_from uuid; o public.chat_once_photos;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  select m.sender into v_from from public.messages m where m.id = p_id and m.recipient = me and m.photo_once;
  if v_from is null or p_key is null or not public._can_message(me, v_from) then
    raise exception 'That photo can''t be opened.' using errcode = '42501';
  end if;
  select * into o from public.chat_once_photos c where c.message_id = p_id for update;
  if o.message_id is null or (o.opened_at is not null and (o.opened_key <> p_key or o.opened_at < now() - interval '2 minutes')) then
    raise exception 'This photo was already opened.' using errcode = '22023';
  end if;
  if o.opened_at is null then
    update public.chat_once_photos c set opened_at = now(), opened_key = p_key where c.message_id = p_id;
    update public.messages m set photo_opened_at = now() where m.id = p_id;
  end if;
  return translate(encode(o.data, 'base64'), E'\n', '');
end $$;
revoke all on function public.open_once_photo(uuid, uuid) from public, anon;
grant execute on function public.open_once_photo(uuid, uuid) to authenticated;

-- The phone has it: delete the picture now instead of after two minutes.
create or replace function public.close_once_photo(p_id uuid, p_key uuid) returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.chat_once_photos c
  using public.messages m
  where m.id = c.message_id and c.message_id = p_id and m.recipient = auth.uid() and c.opened_key = p_key
$$;
revoke all on function public.close_once_photo(uuid, uuid) from public, anon;
grant execute on function public.close_once_photo(uuid, uuid) to authenticated;

-- For phones that never said they have it.
select cron.schedule('delete-opened-once-photos', '*/5 * * * *',
  $$delete from public.chat_once_photos where opened_at < now() - interval '2 minutes'$$);

-- ---------------------------------------------------------------- reading the chat
-- v5 plus photos. Clients never learn that their trainer read a message, so photo_opened stays empty on a
-- photo they sent to their trainer.
create or replace function public.get_chat_v6(p_friend uuid, p_limit int default 100)
returns table (
  id uuid, mine boolean, body text, created_at timestamptz, delivered_at timestamptz, read_at timestamptz,
  hearted_by_me boolean, hearted_by_them boolean,
  ref_session_id uuid, ref_name text, ref_started_at timestamptz, ref_exercise_count int, ref_set_count int,
  ref_day_id uuid, ref_day_name text, ref_split_name text, ref_day_exercise_count int,
  had_ref boolean, voice_path text, voice_seconds int,
  photo_path text, photo_once boolean, photo_w int, photo_h int, photo_opened boolean
)
language sql volatile security definer set search_path = '' as $$
  select c.*, m.photo_path, m.photo_once, m.photo_w, m.photo_h,
    case when not m.photo_once then null
         when m.sender = auth.uid() and exists (select 1 from public.trainer_clients tc where tc.trainer_id = p_friend and tc.client_id = auth.uid()) then null
         else m.photo_opened_at is not null end
  from public.get_chat_v5(p_friend, p_limit) c
  join public.messages m on m.id = c.id
  order by c.created_at
$$;
revoke all on function public.get_chat_v6(uuid, int) from public, anon;
grant execute on function public.get_chat_v6(uuid, int) to authenticated;

-- Inbox preview for photos. Same as before otherwise (20261223000200_trainer_scale.sql).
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
           when last.photo_once then 'View-once photo'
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
    select m.body, m.created_at, m.sender, m.ref_session_id, m.ref_day_id, m.voice_path, m.photo_path, m.photo_once from public.messages m
    -- Written like the index messages_pair_idx, so it goes straight to the newest message of the pair.
    where least(m.sender, m.recipient) = least(auth.uid(), p.other_id)
      and greatest(m.sender, m.recipient) = greatest(auth.uid(), p.other_id)
    order by m.created_at desc limit 1
  ) last on true
  order by last.created_at desc nulls last, 2
$$;
