-- Admin button: reset scar's daily "te quiero" popup (it shows again next time scar opens the app).
create or replace function public.admin_reset_tequiero()
returns timestamptz language plpgsql volatile security definer set search_path = '' as $$
declare t timestamptz := now();
begin
  if not exists (select 1 from public.app_admins where user_id = auth.uid()) then
    raise exception 'not allowed';
  end if;
  update public.profiles set tequiero_reset_at = t
  where id = (select id from auth.users where email = 'scar@users.workout-tracker.invalid');
  if not found then raise exception 'scar account not found'; end if;
  return t;
end $$;
revoke all on function public.admin_reset_tequiero() from public, anon;
grant execute on function public.admin_reset_tequiero() to authenticated;
