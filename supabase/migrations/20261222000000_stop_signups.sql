-- The kill switch ('signups' or 'all') also stops new accounts at the database, whatever way they sign up.
create function public.block_signups() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from app_settings where key = 'kill_switch' and value in ('signups', 'all')) then
    raise exception 'signups_paused';
  end if;
  return new;
end $$;
revoke execute on function public.block_signups() from public, anon, authenticated;
grant execute on function public.block_signups() to service_role;

create trigger block_signups before insert on auth.users
  for each row execute function public.block_signups();
