-- Only trainer accounts can use Trainer mode (martyn, 2026-12-21).
-- profiles.is_trainer is set by an admin (or SQL), never by the user themselves.
alter table public.profiles add column if not exists is_trainer boolean not null default false;

-- Existing trainers: anyone who already has clients.
update public.profiles p set is_trainer = true
where exists (select 1 from public.trainer_clients tc where tc.trainer_id = p.id);
update public.profiles set trainer_mode = false where trainer_mode and not is_trainer;

-- A signed-in user can't make themselves a trainer, and Trainer mode needs a trainer account.
create or replace function public.guard_trainer_flags() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_app_admin() then
    if tg_op = 'INSERT' then
      new.is_trainer := false;
    else
      new.is_trainer := old.is_trainer;
    end if;
  end if;
  if new.trainer_mode and not new.is_trainer then
    new.trainer_mode := false;
  end if;
  return new;
end $$;
revoke execute on function public.guard_trainer_flags() from public, anon, authenticated;
drop trigger if exists profiles_guard_trainer on public.profiles;
create trigger profiles_guard_trainer before insert or update on public.profiles
  for each row execute function public.guard_trainer_flags();

-- Creating client accounts also needs a trainer account.
create or replace function public._require_trainer() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_trainer) then
    raise exception 'Only trainer accounts can add clients.' using errcode = '42501';
  end if;
end $$;
revoke all on function public._require_trainer() from public, anon, authenticated;

create or replace function public.trainer_create_client(p_username text, p_password text, p_gender text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_trainer uuid := auth.uid();
  v_username text := lower(trim(p_username));
  v_email text;
  v_id uuid := gen_random_uuid();
  v_recent int;
begin
  if v_trainer is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform public._require_trainer();
  if v_username !~ '^[a-z0-9][a-z0-9_.-]{2,23}$' then
    raise exception 'Username must be 3–24 characters: letters, numbers, dot, dash or underscore.' using errcode = '22023';
  end if;
  if p_password is null or char_length(p_password) < 1 or char_length(p_password) > 72 then
    raise exception 'Password must be 1–72 characters.' using errcode = '22023';
  end if;
  if p_gender is not null and p_gender not in ('male', 'female') then
    raise exception 'Unknown body model.' using errcode = '22023';
  end if;
  if (select count(*) from public.trainer_clients where trainer_id = v_trainer) >= 200 then
    raise exception 'Client limit reached.' using errcode = '53400';
  end if;
  select count(*) into v_recent from auth.users where created_at > now() - interval '10 minutes';
  if v_recent >= 30 then
    raise exception 'Too many new accounts right now. Try again in a few minutes.' using errcode = '53400';
  end if;

  v_email := v_username || '@users.workout-tracker.invalid';
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'That username is taken.' using errcode = '23505';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('display_name', v_username, 'username', v_username),
    now(), now(), '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (
    gen_random_uuid(), v_id, v_id::text,
    jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
    'email', now(), now(), now()
  );

  -- Profile row comes from the on_auth_user_created trigger.
  if p_gender is not null then
    update public.profiles set gender = p_gender where id = v_id;
  end if;
  insert into public.trainer_clients (trainer_id, client_id) values (v_trainer, v_id);
  return v_id;
end $$;
revoke all on function public.trainer_create_client(text, text, text) from public, anon;
grant execute on function public.trainer_create_client(text, text, text) to authenticated;
