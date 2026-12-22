-- Check-ins (Phase 1, CHK-1..4, CHK-7).
-- A trainer builds check-in forms, assigns one to each client with a schedule (weekly or daily),
-- the client fills it in when it is due, and the trainer reviews it and leaves feedback
-- (text and/or a voice note in the private 'checkin-voice' bucket).
-- Answers are stored as a snapshot ([{id, label, type, value}]) so editing or deleting a form
-- never changes what a past check-in shows.

-- ---------------------------------------------------------------------------
-- Forms: owned by a trainer.
-- ---------------------------------------------------------------------------
create table public.checkin_forms (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  questions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 40 and pg_column_size(questions) < 32000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index checkin_forms_trainer_idx on public.checkin_forms (trainer_id);
create trigger checkin_forms_updated_at before update on public.checkin_forms
  for each row execute function public.set_updated_at();
alter table public.checkin_forms enable row level security;

-- ---------------------------------------------------------------------------
-- Schedules: one per client, written by the client's trainer.
-- ---------------------------------------------------------------------------
create table public.checkin_schedules (
  client_id uuid primary key references auth.users (id) on delete cascade,
  trainer_id uuid not null references auth.users (id) on delete cascade,
  form_id uuid not null references public.checkin_forms (id) on delete restrict,
  frequency text not null default 'weekly' check (frequency in ('weekly', 'daily')),
  weekday int check (weekday between 0 and 6),
  window_hours int not null default 48 check (window_hours between 1 and 168),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (frequency = 'daily' or weekday is not null),
  check (trainer_id <> client_id)
);
create index checkin_schedules_form_idx on public.checkin_schedules (form_id);
create trigger checkin_schedules_updated_at before update on public.checkin_schedules
  for each row execute function public.set_updated_at();
alter table public.checkin_schedules enable row level security;

-- ---------------------------------------------------------------------------
-- Check-ins: one per client per due date.
-- ---------------------------------------------------------------------------
create table public.checkins (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references auth.users (id) on delete cascade,
  trainer_id uuid not null references auth.users (id) on delete cascade,
  form_id uuid references public.checkin_forms (id) on delete set null,
  due_on date not null,
  submitted_at timestamptz not null default now(),
  answers jsonb not null default '[]'::jsonb
    check (jsonb_typeof(answers) = 'array' and pg_column_size(answers) < 64000),
  status text not null default 'submitted' check (status in ('submitted', 'reviewed')),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, due_on)
);
create index checkins_client_idx on public.checkins (client_id, due_on desc);
create index checkins_trainer_idx on public.checkins (trainer_id, status);
create trigger checkins_updated_at before update on public.checkins
  for each row execute function public.set_updated_at();
alter table public.checkins enable row level security;

-- ---------------------------------------------------------------------------
-- Feedback on a check-in (text and/or voice note).
-- ---------------------------------------------------------------------------
create table public.checkin_feedback (
  id uuid primary key default gen_random_uuid(),
  checkin_id uuid not null references public.checkins (id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body text not null default '' check (char_length(body) <= 4000),
  voice_path text check (voice_path is null or char_length(voice_path) <= 200),
  created_at timestamptz not null default now(),
  check (char_length(btrim(body)) > 0 or voice_path is not null)
);
create index checkin_feedback_checkin_idx on public.checkin_feedback (checkin_id, created_at);
alter table public.checkin_feedback enable row level security;

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------

-- Forms: the trainer manages their own; a client reads the form assigned to them.
create policy "checkin_forms: trainer manages own" on public.checkin_forms for all to authenticated
  using (trainer_id = (select auth.uid()))
  with check (
    trainer_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_trainer)
  );
-- Security definer so the forms policy doesn't recurse through the schedules policy (which checks forms).
create or replace function public.my_checkin_form_id() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select form_id from public.checkin_schedules where client_id = auth.uid()
$$;
revoke all on function public.my_checkin_form_id() from public, anon;
grant execute on function public.my_checkin_form_id() to authenticated;

create policy "checkin_forms: client reads assigned" on public.checkin_forms for select to authenticated
  using (id in (select public.my_checkin_form_id()));

-- Schedules: the trainer writes them for their own clients with their own forms; the client reads theirs.
create policy "checkin_schedules: client reads own" on public.checkin_schedules for select to authenticated
  using (client_id = (select auth.uid()));
create policy "checkin_schedules: trainer manages clients" on public.checkin_schedules for all to authenticated
  using (trainer_id = (select auth.uid()) and client_id in (select public.my_client_ids()))
  with check (
    trainer_id = (select auth.uid())
    and client_id in (select public.my_client_ids())
    and exists (select 1 from public.checkin_forms f where f.id = form_id and f.trainer_id = (select auth.uid()))
  );

-- Check-ins: the client reads theirs and submits/edits them until reviewed, always addressed to their
-- current trainer. The trainer reads their clients' check-ins and marks them reviewed.
create policy "checkins: client reads own" on public.checkins for select to authenticated
  using (client_id = (select auth.uid()));
create policy "checkins: client submits" on public.checkins for insert to authenticated
  with check (
    client_id = (select auth.uid())
    and status = 'submitted'
    and reviewed_at is null
    and trainer_id = (select tc.trainer_id from public.trainer_clients tc where tc.client_id = (select auth.uid()))
    and (form_id is null or form_id in (select s.form_id from public.checkin_schedules s where s.client_id = (select auth.uid())))
  );
create policy "checkins: client edits until reviewed" on public.checkins for update to authenticated
  using (client_id = (select auth.uid()) and status = 'submitted')
  with check (client_id = (select auth.uid()) and status = 'submitted' and reviewed_at is null);
create policy "checkins: trainer reads clients" on public.checkins for select to authenticated
  using (client_id in (select public.my_client_ids()));
create policy "checkins: trainer reviews clients" on public.checkins for update to authenticated
  using (client_id in (select public.my_client_ids()))
  with check (client_id in (select public.my_client_ids()));

-- Column guard: a client only changes answers; a trainer only changes the review status.
create or replace function public.checkins_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return new; -- service role / SQL
  end if;
  if tg_op = 'INSERT' then
    new.submitted_at := now();
    new.status := 'submitted';
    new.reviewed_at := null;
    return new;
  end if;
  new.id := old.id;
  new.client_id := old.client_id;
  new.trainer_id := old.trainer_id;
  new.due_on := old.due_on;
  new.created_at := old.created_at;
  if v_uid = old.client_id then
    new.form_id := old.form_id;
    new.status := 'submitted';
    new.reviewed_at := null;
    new.submitted_at := now();
  else
    new.form_id := old.form_id;
    new.answers := old.answers;
    new.submitted_at := old.submitted_at;
    if new.status = 'reviewed' then
      new.reviewed_at := coalesce(old.reviewed_at, now());
    else
      new.reviewed_at := null;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.checkins_guard() from public, anon, authenticated;
create trigger checkins_guard before insert or update on public.checkins
  for each row execute function public.checkins_guard();

-- Feedback: the trainer writes on their clients' check-ins; both sides read it.
create policy "checkin_feedback: read on visible checkins" on public.checkin_feedback for select to authenticated
  using (exists (
    select 1 from public.checkins c
    where c.id = checkin_id
      and (c.client_id = (select auth.uid()) or c.client_id in (select public.my_client_ids()))
  ));
create policy "checkin_feedback: trainer writes" on public.checkin_feedback for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (
      select 1 from public.checkins c
      where c.id = checkin_id
        and c.client_id in (select public.my_client_ids())
        and (voice_path is null or voice_path ~ ('^' || c.client_id::text || '/' || checkin_feedback.id::text || '\.(webm|mp4)$'))
    )
  );
create policy "checkin_feedback: author deletes" on public.checkin_feedback for delete to authenticated
  using (author_id = (select auth.uid()) and exists (
    select 1 from public.checkins c where c.id = checkin_id and c.client_id in (select public.my_client_ids())
  ));

grant select, insert, update, delete on public.checkin_forms, public.checkin_schedules, public.checkins, public.checkin_feedback to authenticated;
revoke all on public.checkin_forms, public.checkin_schedules, public.checkins, public.checkin_feedback from anon;

-- ---------------------------------------------------------------------------
-- Voice notes: private bucket, path '<client_id>/<feedback id>.webm|mp4'.
-- The client's trainer uploads and deletes; the client and their trainer read.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('checkin-voice', 'checkin-voice', false, 10485760, array['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/aac'])
on conflict (id) do update set public = false;

create policy "checkin-voice: read own or clients" on storage.objects for select to authenticated
  using (
    bucket_id = 'checkin-voice'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (storage.foldername(name))[1] in (select c::text from public.my_client_ids() c)
    )
  );
create policy "checkin-voice: trainer uploads" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'checkin-voice'
    and (storage.foldername(name))[1] in (select c::text from public.my_client_ids() c)
  );
create policy "checkin-voice: trainer deletes" on storage.objects for delete to authenticated
  using (
    bucket_id = 'checkin-voice'
    and (storage.foldername(name))[1] in (select c::text from public.my_client_ids() c)
  );
