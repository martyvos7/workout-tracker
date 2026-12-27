-- Voice messages in the trainer <-> client chat (martyn, 2026-12-22).
-- Recordings live in the private 'chat-voice' bucket at '<sender>/<recipient>/<uuid>.webm|mp4' and are only
-- played through expiring signed URLs. Friends can't message, so they can't send or hear these either.
alter table public.messages
  add column if not exists voice_path text,
  add column if not exists voice_seconds int;
alter table public.messages drop constraint if exists messages_voice;
alter table public.messages add constraint messages_voice
  check ((voice_path is null) = (voice_seconds is null) and (voice_seconds is null or voice_seconds between 1 and 600));
-- One message per recording, so a retried send can't post it twice.
create unique index if not exists messages_voice_path on public.messages (voice_path) where voice_path is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-voice', 'chat-voice', false, 10485760, array['audio/webm', 'audio/mp4'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Whether a recording has been sent. An upload that never became a message stays private to its sender.
create or replace function public.chat_voice_sent(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.messages m where m.voice_path = p_path and auth.uid() in (m.sender, m.recipient))
$$;
revoke all on function public.chat_voice_sent(text) from public, anon;
grant execute on function public.chat_voice_sent(text) to authenticated;

-- The other person's id as text, for everyone the caller can message right now.
create or replace function public.my_chat_partners() returns setof text
language sql stable security definer set search_path = '' as $$
  select tc.client_id::text from public.trainer_clients tc where tc.trainer_id = auth.uid()
  union
  select tc.trainer_id::text from public.trainer_clients tc where tc.client_id = auth.uid()
$$;
revoke all on function public.my_chat_partners() from public, anon;
grant execute on function public.my_chat_partners() to authenticated;

create policy "chat-voice: sender uploads" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-voice'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (storage.foldername(name))[2] in (select public.my_chat_partners())
  );
create policy "chat-voice: both sides listen" on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-voice'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text and (storage.foldername(name))[2] in (select public.my_chat_partners()))
      or ((storage.foldername(name))[2] = (select auth.uid())::text and (storage.foldername(name))[1] in (select public.my_chat_partners())
          and public.chat_voice_sent(name))
    )
  );
-- Only recordings that were never sent can be cleaned up; sent messages stay.
create policy "chat-voice: sender deletes unsent" on storage.objects for delete to authenticated
  using (
    bucket_id = 'chat-voice'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not public.chat_voice_sent(name)
  );

create or replace function public.send_voice_message(p_to uuid, p_path text, p_seconds int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_id uuid;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  if not public._can_message(me, p_to) then raise exception 'You can only message your trainer or your clients.' using errcode = '42501'; end if;
  if p_path is null or p_path !~ ('^' || me::text || '/' || p_to::text || '/[0-9a-f-]{36}\.(webm|mp4)$')
     or not exists (select 1 from storage.objects o where o.bucket_id = 'chat-voice' and o.name = p_path) then
    raise exception 'That recording can''t be sent.' using errcode = '22023';
  end if;
  -- Already sent (the phone lost the answer and tried again).
  select m.id into v_id from public.messages m where m.voice_path = p_path;
  if v_id is not null then return v_id; end if;
  if (select count(*) from public.messages m where m.sender = me and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Slow down a little.' using errcode = '53400';
  end if;
  insert into public.messages (sender, recipient, body, voice_path, voice_seconds)
  values (me, p_to, null, p_path, least(greatest(coalesce(p_seconds, 1), 1), 600))
  on conflict (voice_path) where voice_path is not null do nothing
  returning id into v_id;
  if v_id is null then select m.id into v_id from public.messages m where m.voice_path = p_path; end if;
  return v_id;
end $$;
revoke all on function public.send_voice_message(uuid, text, int) from public, anon;
grant execute on function public.send_voice_message(uuid, text, int) to authenticated;

-- v4 plus the recording. Built on v4, so clients still never learn that their trainer read a message.
create or replace function public.get_chat_v5(p_friend uuid, p_limit int default 100)
returns table (
  id uuid, mine boolean, body text, created_at timestamptz, delivered_at timestamptz, read_at timestamptz,
  hearted_by_me boolean, hearted_by_them boolean,
  ref_session_id uuid, ref_name text, ref_started_at timestamptz, ref_exercise_count int, ref_set_count int,
  ref_day_id uuid, ref_day_name text, ref_split_name text, ref_day_exercise_count int,
  had_ref boolean, voice_path text, voice_seconds int
)
language sql volatile security definer set search_path = '' as $$
  select c.*, m.voice_path, m.voice_seconds
  from public.get_chat_v4(p_friend, p_limit) c
  join public.messages m on m.id = c.id
  order by c.created_at
$$;
revoke all on function public.get_chat_v5(uuid, int) from public, anon;
grant execute on function public.get_chat_v5(uuid, int) to authenticated;

-- Inbox preview for a voice message.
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
  )
  select p.other_id,
    coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)),
    pr.avatar_url, p.role,
    coalesce(last.body,
      case when last.voice_path is not null then 'Voice message'
           when last.ref_session_id is not null then 'Shared a workout'
           when last.ref_day_id is not null then 'Shared a plan day' end),
    last.created_at, last.sender = auth.uid(),
    (select count(*)::int from public.messages m
      where m.recipient = auth.uid() and m.sender = p.other_id and m.read_at is null)
  from people p
  join auth.users u on u.id = p.other_id
  left join public.profiles pr on pr.id = p.other_id
  left join lateral (
    select m.body, m.created_at, m.sender, m.ref_session_id, m.ref_day_id, m.voice_path from public.messages m
    where (m.sender = auth.uid() and m.recipient = p.other_id) or (m.sender = p.other_id and m.recipient = auth.uid())
    order by m.created_at desc limit 1
  ) last on true
  order by last.created_at desc nulls last, 2
$$;
