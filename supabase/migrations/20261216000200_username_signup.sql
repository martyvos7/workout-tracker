-- Username + password accounts, no email and no confirmation step.
-- Supabase Auth needs an email-shaped login, so each username maps to a synthetic,
-- never-emailed address: <username>@users.workout-tracker.invalid (".invalid" is a reserved TLD).
-- The account is created already confirmed, then the client signs in with the normal password flow.

create or replace function public.sign_up_with_username(p_username text, p_password text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := lower(trim(p_username));
  v_email text;
  v_id uuid := gen_random_uuid();
  v_recent int;
begin
  if v_username !~ '^[a-z0-9][a-z0-9_.-]{2,23}$' then
    raise exception 'Username must be 3–24 characters: letters, numbers, dot, dash or underscore.' using errcode = '22023';
  end if;
  if p_password is null or char_length(p_password) < 8 or char_length(p_password) > 72 then
    raise exception 'Password must be 8–72 characters.' using errcode = '22023';
  end if;
  v_email := v_username || '@users.workout-tracker.invalid';

  -- Basic abuse guard: cap account creation across the whole app.
  select count(*) into v_recent from auth.users where created_at > now() - interval '10 minutes';
  if v_recent >= 30 then
    raise exception 'Too many new accounts right now. Try again in a few minutes.' using errcode = '53400';
  end if;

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
end $$;

revoke all on function public.sign_up_with_username(text, text) from public;
grant execute on function public.sign_up_with_username(text, text) to anon, authenticated;
