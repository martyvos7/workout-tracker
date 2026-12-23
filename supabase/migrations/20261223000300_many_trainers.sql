-- Room for hundreds of trainers (martyn, 2026-12-23: the "300 trainers" UI upgrades).
-- 1. Trainers page for the app admin: approve, pause, new password. Account facts only, no training data.
-- 2. A trainer's own brand (name, logo, welcome) for the invite page and their clients' Trainer tab.
-- 3. One reusable join link per trainer; everyone who uses it waits until the trainer accepts.
-- 4. Labels to group clients, and one message to many clients.
-- 5. Sign-ups: trainers adding clients no longer use up the limit for the whole app.

-- ---------------------------------------------------------------------------
-- 1. Trainer accounts
-- ---------------------------------------------------------------------------
-- Kept apart from profiles, which people can update themselves. No policies: functions only.
create table public.trainer_status (
  user_id uuid primary key references auth.users (id) on delete cascade,
  requested_at timestamptz,
  paused_at timestamptz
);
alter table public.trainer_status enable row level security;
revoke all on public.trainer_status from anon, authenticated;

-- Everyone with clients is a trainer from here on, so nobody loses access by this change.
update public.profiles p set is_trainer = true
where not p.is_trainer and exists (select 1 from public.trainer_clients tc where tc.trainer_id = p.id);

-- Links of trainers who aren't paused. Used inside security definer functions only.
create view public._active_trainer_clients as
  select tc.* from public.trainer_clients tc
  join public.profiles p on p.id = tc.trainer_id
  where p.is_trainer;
revoke all on public._active_trainer_clients from public, anon, authenticated;

-- A paused trainer loses access to client data everywhere: through the policies (my_client_ids)
-- and through the functions that look up the link themselves. Only the table name changes in them.
do $do$
declare
  f regprocedure;
  def text;
begin
  foreach f in array array[
    'public.my_client_ids()'::regprocedure,
    'public.trainer_set_client_password(uuid, text)'::regprocedure,
    'public.trainer_clients_overview()'::regprocedure,
    'public.trainer_client_prs(uuid)'::regprocedure,
    'public.trainer_clients_last_seen()'::regprocedure,
    'public.trainer_live_workout(uuid)'::regprocedure,
    'public._lock_client_live_session(uuid)'::regprocedure
  ] loop
    def := pg_get_functiondef(f);
    if position('public.trainer_clients' in def) = 0 then
      raise exception 'Client link not found in %', f;
    end if;
    execute regexp_replace(def, 'public\.trainer_clients\M', 'public._active_trainer_clients', 'g');
  end loop;
end $do$;

create or replace function public._require_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_app_admin() then raise exception 'Not allowed.' using errcode = '42501'; end if;
end $$;
revoke all on function public._require_admin() from public, anon, authenticated;

create or replace function public._account_id(p_username text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from auth.users where email = lower(trim(p_username)) || '@users.workout-tracker.invalid'
$$;
revoke all on function public._account_id(text) from public, anon, authenticated;

-- Trainers, people who asked to become one, and paused trainers.
create or replace function public.admin_trainers()
returns table (username text, brand_name text, status text, clients int, created_at timestamptz, last_seen_at timestamptz, requested_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_admin();
  return query
    select split_part(u.email, '@', 1), b.name,
      case when p.is_trainer then 'active' when s.paused_at is not null then 'paused' else 'waiting' end,
      (select count(*)::int from public.trainer_clients tc where tc.trainer_id = p.id),
      u.created_at::timestamptz, p.last_seen_at, s.requested_at
    from public.profiles p
    join auth.users u on u.id = p.id
    left join public.trainer_status s on s.user_id = p.id
    left join public.trainer_brands b on b.trainer_id = p.id
    where (p.is_trainer or s.paused_at is not null or s.requested_at is not null)
      and u.email <> 'demo@users.workout-tracker.invalid'
    order by 1;
end $$;

-- Make someone a trainer (also: approve, or end a pause), or pause a trainer. A pause keeps their
-- clients and everything they made; they just can't open Trainer mode or see clients until it ends.
create or replace function public.admin_set_trainer(p_username text, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := public._account_id(p_username);
begin
  perform public._require_admin();
  if v_id is null then raise exception 'No account with that username.' using errcode = 'P0002'; end if;
  if not p_on and exists (select 1 from public.app_admins where user_id = v_id) then
    raise exception 'You can''t pause an admin.' using errcode = '22023';
  end if;
  if not p_on and not exists (select 1 from public.profiles where id = v_id and is_trainer) then
    -- Not a trainer: this turns down their request.
    delete from public.trainer_status where user_id = v_id and paused_at is null;
    return;
  end if;
  update public.profiles set is_trainer = p_on where id = v_id;
  if p_on then
    delete from public.trainer_status where user_id = v_id;
  else
    insert into public.trainer_status (user_id, paused_at) values (v_id, now())
    on conflict (user_id) do update set paused_at = now(), requested_at = null;
  end if;
end $$;

-- For a trainer who forgot theirs. Trainers only, never another admin.
create or replace function public.admin_set_trainer_password(p_username text, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := public._account_id(p_username);
begin
  perform public._require_admin();
  if v_id is null or not exists (select 1 from public.profiles where id = v_id and is_trainer)
     or exists (select 1 from public.app_admins where user_id = v_id) then
    raise exception 'Only for trainer accounts.' using errcode = '42501';
  end if;
  if p_password is null or char_length(p_password) < 8 or char_length(p_password) > 72 then
    raise exception 'Password must be 8–72 characters.' using errcode = '22023';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = v_id;
end $$;

-- For everyone: ask to become a trainer, and see where that stands.
create or replace function public.my_trainer_request() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.profiles where id = auth.uid() and is_trainer) then 'trainer'
    when s.paused_at is not null then 'paused'
    when s.requested_at is not null then 'waiting'
    else 'none' end
  from (select 1) one left join public.trainer_status s on s.user_id = auth.uid()
$$;
create or replace function public.request_trainer(p_on boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if exists (select 1 from public.profiles where id = auth.uid() and is_trainer) then return; end if;
  if p_on then
    insert into public.trainer_status (user_id, requested_at) values (auth.uid(), now()) on conflict (user_id) do nothing;
  else
    delete from public.trainer_status where user_id = auth.uid() and paused_at is null;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Brand
-- ---------------------------------------------------------------------------
create table public.trainer_brands (
  trainer_id uuid primary key references auth.users (id) on delete cascade,
  name text check (name is null or char_length(name) between 1 and 40),
  welcome text check (welcome is null or char_length(welcome) between 1 and 300),
  -- Small picture made on the phone. Only plain image types, so it can't carry a script.
  logo text check (logo is null or (char_length(logo) <= 150000 and logo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$')),
  updated_at timestamptz not null default now()
);
create trigger trainer_brands_updated_at before update on public.trainer_brands
  for each row execute function public.set_updated_at();
alter table public.trainer_brands enable row level security;
revoke all on public.trainer_brands from anon, authenticated;
grant select, insert, update on public.trainer_brands to authenticated;
create policy "trainer_brands: trainer manages own" on public.trainer_brands for all to authenticated
  using (trainer_id = (select auth.uid()))
  with check (trainer_id = (select auth.uid()) and (select public.is_trainer_account()));
create policy "trainer_brands: clients read their trainer's" on public.trainer_brands for select to authenticated
  using (trainer_id in (select public.my_trainer_ids()));

-- ---------------------------------------------------------------------------
-- 3. Reusable join link
-- ---------------------------------------------------------------------------
create table public.trainer_join_links (
  trainer_id uuid primary key references auth.users (id) on delete cascade,
  token text not null unique default translate(encode(extensions.gen_random_bytes(12), 'base64'), '+/', '-_'),
  created_at timestamptz not null default now()
);
alter table public.trainer_join_links enable row level security;
revoke all on public.trainer_join_links from anon, authenticated;
grant select, delete on public.trainer_join_links to authenticated;
create policy "trainer_join_links: trainer reads own" on public.trainer_join_links for select to authenticated
  using (trainer_id = (select auth.uid()));
-- Deleting it turns the link off.
create policy "trainer_join_links: trainer deletes own" on public.trainer_join_links for delete to authenticated
  using (trainer_id = (select auth.uid()));

-- One open request per person. They can take it back; the trainer answers it.
create table public.join_requests (
  client_id uuid primary key references auth.users (id) on delete cascade,
  trainer_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (client_id <> trainer_id)
);
create index join_requests_trainer_idx on public.join_requests (trainer_id, created_at);
alter table public.join_requests enable row level security;
revoke all on public.join_requests from anon, authenticated;
grant select, delete on public.join_requests to authenticated;
create policy "join_requests: own" on public.join_requests for select to authenticated using (client_id = (select auth.uid()));
create policy "join_requests: take back own" on public.join_requests for delete to authenticated using (client_id = (select auth.uid()));

-- My link; made on first use. p_new replaces it, so the old one (and its QR code) stops working.
create or replace function public.my_join_link(p_new boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare v_token text;
begin
  perform public._require_trainer();
  if p_new then delete from public.trainer_join_links where trainer_id = auth.uid(); end if;
  insert into public.trainer_join_links (trainer_id) values (auth.uid()) on conflict (trainer_id) do nothing;
  select token into v_token from public.trainer_join_links where trainer_id = auth.uid();
  return v_token;
end $$;

-- Public: what the invite page shows, for one-time and reusable links. Nothing for a dead link.
create or replace function public.join_info(p_token text)
returns table (valid boolean, reusable boolean, trainer_username text, brand_name text, welcome text, logo text, avatar_url text)
language sql stable security definer set search_path = '' as $$
  with link as (
    select trainer_id, false as reusable from public.client_invites where token = p_token and used_by is null and expires_at > now()
    union all
    select trainer_id, true from public.trainer_join_links where token = p_token
    limit 1
  )
  select true, l.reusable, coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)), b.name, b.welcome, b.logo, p.avatar_url
  from link l
  join auth.users u on u.id = l.trainer_id
  join public.profiles p on p.id = l.trainer_id and p.is_trainer
  left join public.trainer_brands b on b.trainer_id = l.trainer_id
$$;

-- Signed in: use either kind of link. 'joined' (one-time link) or 'requested' (reusable link).
create or replace function public.join_trainer(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_trainer uuid;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select l.trainer_id into v_trainer from public.trainer_join_links l
  join public.profiles p on p.id = l.trainer_id and p.is_trainer where l.token = p_token;
  if v_trainer is null then
    perform public.accept_invite(p_token);
    delete from public.join_requests where client_id = v_uid;
    return 'joined';
  end if;
  if v_trainer = v_uid then
    raise exception 'This is your own invite link. Send it to your client.' using errcode = '22023';
  end if;
  if exists (select 1 from public.trainer_clients where client_id = v_uid and trainer_id = v_trainer) then
    raise exception 'You are already this trainer''s client.' using errcode = '23505';
  elsif exists (select 1 from public.trainer_clients where client_id = v_uid) then
    raise exception 'You already have a trainer. Ask them to remove you first.' using errcode = '23505';
  end if;
  if (select count(*) from public.join_requests where trainer_id = v_trainer) >= 500 then
    raise exception 'This trainer has too many requests waiting. Try again later.' using errcode = '53400';
  end if;
  insert into public.join_requests (client_id, trainer_id) values (v_uid, v_trainer)
  on conflict (client_id) do update set trainer_id = excluded.trainer_id, created_at = now();
  return 'requested';
end $$;

-- Trainer: who is waiting. Only the username and when.
create or replace function public.list_join_requests()
returns table (client_id uuid, username text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.client_id, coalesce(u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)), r.created_at
  from public.join_requests r join auth.users u on u.id = r.client_id
  where r.trainer_id = auth.uid() and public.is_trainer_account()
  order by r.created_at
$$;

create or replace function public.answer_join_request(p_client uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public._require_trainer();
  delete from public.join_requests where client_id = p_client and trainer_id = auth.uid();
  if not found then raise exception 'That request is gone. They may have taken it back.' using errcode = 'P0002'; end if;
  if not p_accept then return; end if;
  if exists (select 1 from public.trainer_clients where client_id = p_client) then
    raise exception 'They already have a trainer.' using errcode = '23505';
  end if;
  if (select count(*) from public.trainer_clients where trainer_id = auth.uid()) >= 1000 then
    raise exception 'Client limit reached.' using errcode = '53400';
  end if;
  insert into public.trainer_clients (trainer_id, client_id) values (auth.uid(), p_client);
end $$;

-- Client: the trainer I'm waiting for, or no row.
create or replace function public.my_join_request()
returns table (trainer_username text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select coalesce(b.name, u.raw_user_meta_data ->> 'username', split_part(u.email, '@', 1)), r.created_at
  from public.join_requests r
  join auth.users u on u.id = r.trainer_id
  left join public.trainer_brands b on b.trainer_id = r.trainer_id
  where r.client_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------
-- 4. Labels and a message to many clients
-- ---------------------------------------------------------------------------
-- Own table and not a column on trainer_clients: clients can read their link, but labels are for the trainer only.
create table public.client_labels (
  trainer_id uuid not null,
  client_id uuid not null,
  label text not null check (char_length(label) between 1 and 24 and label = btrim(label)),
  primary key (trainer_id, client_id, label),
  foreign key (trainer_id, client_id) references public.trainer_clients (trainer_id, client_id) on delete cascade
);
alter table public.client_labels enable row level security;
revoke all on public.client_labels from anon, authenticated;
grant select on public.client_labels to authenticated;
create policy "client_labels: trainer reads own" on public.client_labels for select to authenticated
  using (trainer_id = (select auth.uid()));

create or replace function public.label_clients(p_clients uuid[], p_label text, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_label text := btrim(p_label);
begin
  perform public._require_trainer();
  if v_label is null or char_length(v_label) not between 1 and 24 then
    raise exception 'Keep the group name to 24 characters.' using errcode = '22023';
  end if;
  if not p_on then
    delete from public.client_labels where trainer_id = auth.uid() and client_id = any(p_clients) and label = v_label;
    return;
  end if;
  if (select count(distinct label) from public.client_labels where trainer_id = auth.uid() and label <> v_label) >= 30 then
    raise exception 'You can have 30 groups. Remove one first.' using errcode = '53400';
  end if;
  insert into public.client_labels (trainer_id, client_id, label)
  select auth.uid(), tc.client_id, v_label from public.trainer_clients tc
  where tc.trainer_id = auth.uid() and tc.client_id = any(p_clients)
  on conflict do nothing;
end $$;

-- bulk = sent to many people at once, so it doesn't count towards the 30 chat messages a minute.
alter table public.messages add column bulk boolean not null default false;
create index if not exists messages_sender_time_idx on public.messages (sender, created_at desc);
do $do$
declare
  f regprocedure;
  def text;
begin
  foreach f in array array[
    'public.send_chat_message_v3(uuid, text, uuid, uuid)'::regprocedure,
    'public.send_voice_message(uuid, text, int)'::regprocedure
  ] loop
    def := pg_get_functiondef(f);
    if position('where m.sender = me and m.created_at >' in def) = 0 then
      raise exception 'Message limit not found in %', f;
    end if;
    execute replace(def, 'where m.sender = me and m.created_at >', 'where m.sender = me and not m.bulk and m.created_at >');
  end loop;
end $do$;

-- Each client gets it in their own chat and doesn't see who else did. Returns how many got it.
create or replace function public.message_clients(p_clients uuid[], p_body text) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  n int;
begin
  perform public._require_trainer();
  if v_body = '' then raise exception 'Message is empty.' using errcode = '22023'; end if;
  if char_length(v_body) > 1000 then raise exception 'Keep the message to 1000 characters.' using errcode = '22023'; end if;
  -- Rows of one send share their created_at.
  if (select count(distinct created_at) from public.messages where sender = auth.uid() and bulk and created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'Slow down a little.' using errcode = '53400';
  end if;
  insert into public.messages (sender, recipient, body, bulk)
  select auth.uid(), tc.client_id, v_body, true from public.trainer_clients tc
  where tc.trainer_id = auth.uid() and tc.client_id = any(p_clients);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Sign-up limits
-- ---------------------------------------------------------------------------
-- Adding clients: 100 per trainer per 10 minutes, whatever other trainers do.
-- Signing up: 300 in the whole app per 10 minutes instead of 30.
do $do$
declare
  def text;
  v_all text := 'from auth.users where created_at > now() - interval ''10 minutes''';
begin
  def := pg_get_functiondef('public.trainer_create_client(text, text, text)'::regprocedure);
  if position(v_all in def) = 0 or position('v_recent >= 30 then' in def) = 0 then raise exception 'Limit not found in trainer_create_client'; end if;
  def := replace(def, v_all, 'from public.trainer_clients where trainer_id = v_trainer and created_at > now() - interval ''10 minutes''');
  execute replace(def, 'v_recent >= 30 then', 'v_recent >= 100 then');
  def := pg_get_functiondef('public.sign_up_with_username(text, text)'::regprocedure);
  if position('v_recent >= 30 then' in def) = 0 then raise exception 'Limit not found in sign_up_with_username'; end if;
  execute replace(def, 'v_recent >= 30 then', 'v_recent >= 300 then');
end $do$;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------
do $do$
declare f regprocedure;
begin
  foreach f in array array[
    'public.admin_trainers()'::regprocedure, 'public.admin_set_trainer(text, boolean)', 'public.admin_set_trainer_password(text, text)',
    'public.my_trainer_request()', 'public.request_trainer(boolean)',
    'public.my_join_link(boolean)', 'public.join_info(text)', 'public.join_trainer(text)', 'public.list_join_requests()',
    'public.answer_join_request(uuid, boolean)', 'public.my_join_request()',
    'public.label_clients(uuid[], text, boolean)', 'public.message_clients(uuid[], text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $do$;
grant execute on function public.join_info(text) to anon;
