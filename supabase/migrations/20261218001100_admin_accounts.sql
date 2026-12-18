-- Admin (martyn): list of account usernames with sign-up date. Account names only:
-- no workouts, weights, messages or anything else. The demo account is left out.
create or replace function public.admin_accounts()
returns table (username text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_app_admin() then raise exception 'Not allowed.' using errcode = '42501'; end if;
  return query
    select split_part(u.email, '@', 1), u.created_at
    from auth.users u
    where u.email like '%@users.workout-tracker.invalid'
      and u.email <> 'demo@users.workout-tracker.invalid'
    order by u.created_at desc;
end $$;
revoke all on function public.admin_accounts() from public, anon;
grant execute on function public.admin_accounts() to authenticated;
