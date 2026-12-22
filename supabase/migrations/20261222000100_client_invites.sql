-- Client invite links (ONB-1, 2026-12-22).
-- A trainer makes a single-use link (<origin>/join?code=<token>) and sends it to a new client.
-- The person opens it, makes an account (or signs in) and accepts: that links them to the trainer
-- in trainer_clients. Links expire after 14 days. One trainer per client still holds.
-- Invites are made and accepted only through the RPCs below; the table itself is read/delete-only
-- for the trainer who made them, and invisible to everyone else.

create table if not exists public.client_invites (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null references auth.users (id) on delete cascade,
  -- 18 random bytes, URL-safe base64 (24 chars, no padding).
  token text not null unique default translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_'),
  note text check (note is null or char_length(note) <= 80),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz
);
create index if not exists client_invites_trainer_idx on public.client_invites (trainer_id, created_at desc);
alter table public.client_invites enable row level security;

-- Trainer: see and revoke (delete) own invites. No insert/update policy: use create_invite / accept_invite.
create policy "client_invites: trainer reads own" on public.client_invites for select to authenticated
  using (trainer_id = (select auth.uid()));
create policy "client_invites: trainer deletes own" on public.client_invites for delete to authenticated
  using (trainer_id = (select auth.uid()));
revoke all on public.client_invites from anon;
revoke insert, update on public.client_invites from authenticated;

-- Make an invite link. Trainer accounts only.
create or replace function public.create_invite(p_note text default null)
returns public.client_invites
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.client_invites;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform public._require_trainer();
  if v_note is not null and char_length(v_note) > 80 then
    raise exception 'Keep the note to 80 characters.' using errcode = '22023';
  end if;
  if (select count(*) from public.client_invites
      where trainer_id = auth.uid() and used_by is null and expires_at > now()) >= 50 then
    raise exception 'Too many open invites. Revoke some first.' using errcode = '53400';
  end if;
  insert into public.client_invites (trainer_id, note) values (auth.uid(), v_note) returning * into v_row;
  return v_row;
end $$;
revoke all on function public.create_invite(text) from public, anon;
grant execute on function public.create_invite(text) to authenticated;

-- Public: who sent this invite, and can it still be used? Returns only the trainer's username
-- (null when the link is not usable) and a valid flag. Callable without signing in.
create or replace function public.invite_info(p_token text)
returns table (trainer_username text, valid boolean)
language sql stable security definer set search_path = '' as $$
  select
    case when ok then uname end,
    coalesce(ok, false)
  from (select 1) one
  left join lateral (
    select coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)) as uname,
      (i.used_by is null and i.expires_at > now() and p.is_trainer) as ok
    from public.client_invites i
    join auth.users u on u.id = i.trainer_id
    join public.profiles p on p.id = i.trainer_id
    where i.token = p_token
  ) x on true
$$;
revoke all on function public.invite_info(text) from public;
grant execute on function public.invite_info(text) to anon, authenticated;

-- Signed in: use the invite. Links the caller to the trainer and marks the token used.
create or replace function public.accept_invite(p_token text)
returns table (trainer_id uuid, trainer_username text)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.client_invites;
  v_current uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_inv from public.client_invites where token = p_token for update;
  if not found then
    raise exception 'This invite link is not valid.' using errcode = '22023';
  end if;
  if v_inv.used_by is not null then
    raise exception 'This invite link has already been used.' using errcode = '22023';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'This invite link has expired. Ask your trainer for a new one.' using errcode = '22023';
  end if;
  if v_inv.trainer_id = v_uid then
    raise exception 'This is your own invite link. Send it to your client.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = v_inv.trainer_id and is_trainer) then
    raise exception 'This invite link is not valid.' using errcode = '22023';
  end if;
  select tc.trainer_id into v_current from public.trainer_clients tc where tc.client_id = v_uid;
  if v_current = v_inv.trainer_id then
    raise exception 'You are already this trainer''s client.' using errcode = '23505';
  elsif v_current is not null then
    raise exception 'You already have a trainer. Remove them in Settings first.' using errcode = '23505';
  end if;
  if (select count(*) from public.trainer_clients tc where tc.trainer_id = v_inv.trainer_id) >= 200 then
    raise exception 'This trainer can''t take more clients.' using errcode = '53400';
  end if;

  insert into public.trainer_clients (trainer_id, client_id) values (v_inv.trainer_id, v_uid);
  update public.client_invites set used_by = v_uid, used_at = now() where id = v_inv.id;

  return query
    select v_inv.trainer_id, coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1))
    from auth.users u where u.id = v_inv.trainer_id;
end $$;
revoke all on function public.accept_invite(text) from public, anon;
grant execute on function public.accept_invite(text) to authenticated;
