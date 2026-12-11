-- Gaps found while wiring routes and jobs.
-- posts.status already allows 'needs_reconnect' (init); a test pins it.

alter table public.profiles add column deleted_at timestamptz;
create index profiles_deleted_at on public.profiles(deleted_at) where deleted_at is not null;

-- Replaces the attempts = -1 convention for denied device codes.
alter table public.device_codes add column denied_at timestamptz;

-- Kill switch store: written by admin/spend-watch (service role), read by routes and jobs.
create table public.app_settings (
  key text primary key,
  value text not null,
  reason text,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
grant all on public.app_settings to service_role;
insert into public.app_settings(key, value) values ('kill_switch', 'none');

-- Atomic strike counter; returns the new count. Used by the upload routes and the validate job.
create function public.add_upload_strike(p_user uuid)
returns int language sql security definer set search_path = public as $$
  update profiles set upload_strikes = upload_strikes + 1 where id = p_user returning upload_strikes
$$;
revoke execute on function public.add_upload_strike(uuid) from public, anon, authenticated;
grant execute on function public.add_upload_strike(uuid) to service_role;
