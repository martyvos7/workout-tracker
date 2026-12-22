-- Trainers can unsend messages (martyn, 2026-12-23): the message is deleted for both sides.
-- Only messages the trainer sent themselves, and only while the two are still linked. Clients can't unsend.
-- Returns the path of its recording if it was a voice message: once the message is gone, the
-- 'chat-voice' policies let the sender remove the file, and nobody else can open it.
create or replace function public.unsend_message(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_path text;
begin
  if me is null then raise exception 'Not signed in.'; end if;
  delete from public.messages m
  where m.id = p_id and m.sender = me
    and exists (select 1 from public.trainer_clients tc where tc.trainer_id = me and tc.client_id = m.recipient)
  returning m.voice_path into v_path;
  if not found then raise exception 'That message can''t be unsent.' using errcode = '42501'; end if;
  return v_path;
end $$;
revoke all on function public.unsend_message(uuid) from public, anon;
grant execute on function public.unsend_message(uuid) to authenticated;
