-- Only the trainer can end a trainer/client link (martyn, 2026-12-22).
-- Before this, a client could also delete their own link. Deleting an account still removes its links.
drop policy "trainer_clients: delete own links" on public.trainer_clients;
create policy "trainer_clients: trainer deletes own links" on public.trainer_clients for delete to authenticated
  using (trainer_id = (select auth.uid()));

-- Same function as in 20261222000100_client_invites.sql; only the "already have a trainer" text changes,
-- because clients can no longer remove their trainer in Settings.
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
    raise exception 'You already have a trainer. Ask them to remove you first.' using errcode = '23505';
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
