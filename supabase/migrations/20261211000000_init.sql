-- All writes go through the server (service_role bypasses RLS); authenticated only reads own rows.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  adult_confirmed_at timestamptz,
  paddle_customer_id text unique,
  trial_used_at timestamptz,
  upload_strikes int not null default 0,
  blocked_at timestamptz,
  is_admin boolean not null default false,
  created_at timestamptz default now()
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  paddle_subscription_id text not null unique,
  plan text check (plan in ('cheap','pro')),
  billing_interval text check (billing_interval in ('month','year')),
  status text check (status in ('active','past_due','paused','canceled')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz default now()
);
create index on public.subscriptions(user_id);

create table public.credit_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  delta int not null check (delta <> 0),
  bucket text not null check (bucket in ('plan','pack','trial','referral')),
  reason text not null,
  ref text not null unique,
  grant_id bigint references public.credit_ledger(id),
  expires_at timestamptz,
  created_at timestamptz default now(),
  check ((grant_id is null and delta > 0) or (grant_id is not null and delta in (-1, 1)))
);
create index on public.credit_ledger(user_id);
create index on public.credit_ledger(grant_id);

-- No user_id on purpose: claims must survive account deletion.
create table public.trial_claims (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('email','install','universe','ip24')),
  value_hash text not null,
  created_at timestamptz default now()
);
create unique index trial_claims_unique on public.trial_claims(kind, value_hash) where kind <> 'ip24';
create index on public.trial_claims(kind, value_hash, created_at);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) <= 60),
  install_id_hash text not null,
  token_hash text not null unique,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz default now()
);
create index on public.devices(user_id);

create table public.device_codes (
  id uuid primary key default gen_random_uuid(),
  device_code_hash text not null unique,
  user_code text not null unique,
  install_id_hash text not null,
  device_name text not null check (char_length(device_name) <= 60),
  user_id uuid references public.profiles(id) on delete cascade,
  approved_at timestamptz,
  expires_at timestamptz not null,
  attempts int not null default 0,
  created_at timestamptz default now()
);
create index on public.device_codes(user_id);

create table public.games (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  universe_id bigint not null,
  place_id bigint,
  name text not null check (char_length(name) <= 100),
  profile jsonb not null default '{}',
  ownership_confirmed_at timestamptz not null,
  created_at timestamptz default now(),
  unique (user_id, universe_id)
);
create index on public.games(user_id);

create table public.game_post_settings (
  game_id uuid primary key references public.games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  platforms text[] not null default '{youtube,tiktok,instagram}',
  times text[] not null default '{18:00}',
  per_day int not null default 1 check (per_day between 1 and 3),
  timezone text not null default 'UTC',
  autopilot boolean not null default false,
  tiktok jsonb,
  updated_at timestamptz default now()
);
create index on public.game_post_settings(user_id);

create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  text text not null check (char_length(text) <= 300),
  evidence jsonb not null default '[]',
  confidence real not null check (confidence between 0 and 1),
  created_at timestamptz default now(),
  retired_at timestamptz
);
create index on public.lessons(game_id);
create index on public.lessons(user_id);

create table public.batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  game_id uuid not null references public.games(id) on delete cascade,
  status text not null default 'running' check (status in ('running','done','cancelled','failed')),
  requested int not null check (requested between 1 and 14),
  made int not null default 0,
  created_at timestamptz default now()
);
create index on public.batches(user_id);
create index on public.batches(game_id);
create unique index batches_one_running on public.batches(user_id) where status = 'running';

create table public.videos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  batch_id uuid references public.batches(id) on delete set null,
  game_id uuid not null references public.games(id) on delete cascade,
  type text not null check (type in ('gameplay_highlight','progression','ai_hook')),
  recipe jsonb,
  status text not null default 'reserved' check (status in ('reserved','recording','uploading','validating','ready','awaiting_approval','approved','posted','failed','refunded','rejected')),
  master_key text,
  preview_key text,
  bytes bigint check (bytes >= 0),
  duration_s real,
  is_trial boolean not null default false,
  has_ai boolean not null default false,
  error text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index on public.videos(user_id);
create index on public.videos(batch_id);
create index on public.videos(game_id);

create table public.moments (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  clip_key text not null,
  start_s real not null,
  end_s real not null check (end_s > start_s),
  signals jsonb not null default '[]',
  heuristic_score real,
  ai_score real,
  used boolean not null default false
);
create index on public.moments(video_id);
create index on public.moments(user_id);

create table public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('youtube','tiktok','instagram')),
  platform_user_id text not null,
  handle text check (char_length(handle) <= 100),
  access_enc text,
  refresh_enc text,
  key_version int not null default 1,
  expires_at timestamptz,
  scopes text[] not null default '{}',
  status text not null default 'active' check (status in ('active','needs_reconnect','revoked')),
  created_at timestamptz default now(),
  unique (user_id, platform, platform_user_id)
);
create index on public.social_accounts(user_id);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  video_id uuid not null references public.videos(id) on delete cascade,
  social_account_id uuid references public.social_accounts(id) on delete set null,
  platform text not null check (platform in ('youtube','tiktok','instagram')),
  title text check (char_length(title) <= 100),
  caption text check (char_length(caption) <= 5000),
  hashtags text[] not null default '{}',
  platform_opts jsonb not null default '{}',
  slot_at timestamptz,
  status text not null default 'draft' check (status in ('draft','scheduled','publishing','published','failed','needs_reconnect','cancelled')),
  platform_post_id text,
  attempts int not null default 0,
  last_error text,
  run_id text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (video_id, platform)
);
create index on public.posts(user_id);
create index on public.posts(video_id);
create index on public.posts(social_account_id);

create table public.post_stats (
  id bigint generated always as identity primary key,
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  checkpoint text not null check (checkpoint in ('24h','72h','7d')),
  metrics jsonb not null,
  fetched_at timestamptz default now(),
  unique (post_id, checkpoint)
);
create index on public.post_stats(user_id);

create table public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  video_id uuid references public.videos(id) on delete set null,
  provider text not null,
  model text not null,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  seconds real not null default 0,
  cost_usd numeric(10,4) not null,
  created_at timestamptz default now()
);
create index on public.ai_usage(user_id, created_at);
create index on public.ai_usage(video_id);

create table public.ai_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  video_id uuid not null references public.videos(id) on delete cascade,
  provider text not null,
  external_id text,
  secret_hash text not null,
  status text not null default 'pending' check (status in ('pending','completed','failed','nsfw')),
  result_key text,
  cost_usd numeric(10,4),
  created_at timestamptz default now()
);
create index on public.ai_jobs(user_id);
create index on public.ai_jobs(video_id);

create table public.hooks (
  id text primary key,
  structure text not null,
  template text not null,
  needs text[] not null default '{}',
  platforms text[] not null default '{}',
  uses int not null default 0,
  wins int not null default 0
);

create table public.referrals (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  referrer_id uuid not null references public.profiles(id) on delete cascade,
  referred_id uuid unique references public.profiles(id) on delete set null,
  rewarded_at timestamptz,
  created_at timestamptz default now()
);
create index on public.referrals(referrer_id);

create table public.email_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  ref text not null,
  sent_at timestamptz default now(),
  unique (user_id, kind, ref)
);
create index on public.email_log(user_id);

create table public.billing_events (
  event_id text primary key,
  type text not null,
  occurred_at timestamptz not null,
  processed_at timestamptz default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz default now()
);
create index on public.notifications(user_id);

create table public.audit_log (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  action text not null,
  ip_hash text,
  meta jsonb not null default '{}',
  at timestamptz default now()
);
create index on public.audit_log(user_id);

-- RLS on every table
alter table public.profiles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.credit_ledger enable row level security;
alter table public.trial_claims enable row level security;
alter table public.devices enable row level security;
alter table public.device_codes enable row level security;
alter table public.games enable row level security;
alter table public.game_post_settings enable row level security;
alter table public.lessons enable row level security;
alter table public.batches enable row level security;
alter table public.videos enable row level security;
alter table public.moments enable row level security;
alter table public.social_accounts enable row level security;
alter table public.posts enable row level security;
alter table public.post_stats enable row level security;
alter table public.ai_usage enable row level security;
alter table public.ai_jobs enable row level security;
alter table public.hooks enable row level security;
alter table public.referrals enable row level security;
alter table public.email_log enable row level security;
alter table public.billing_events enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_log enable row level security;

-- Privileges
revoke all on all tables in schema public from anon, authenticated;

grant select on public.profiles, public.subscriptions, public.credit_ledger, public.games,
  public.game_post_settings, public.lessons, public.batches, public.videos, public.posts,
  public.post_stats, public.notifications to authenticated;
grant select (id, user_id, name, last_seen_at, revoked_at, created_at) on public.devices to authenticated;
grant select (id, user_id, platform, handle, status, expires_at, created_at) on public.social_accounts to authenticated;
grant select (id, code, referrer_id, rewarded_at, created_at) on public.referrals to authenticated;

create policy own_rows on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy own_rows on public.subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.credit_ledger for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.games for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.game_post_settings for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.lessons for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.batches for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.videos for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.posts for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.post_stats for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.devices for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.social_accounts for select to authenticated using (user_id = (select auth.uid()));
create policy own_rows on public.referrals for select to authenticated using (referrer_id = (select auth.uid()));

grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Functions
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, email) values (new.id, coalesce(new.email, '')) on conflict do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to service_role;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.grant_credits(p_user uuid, p_n int, p_bucket text, p_ref text, p_expires timestamptz)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if p_n is null or p_n <= 0 then raise exception 'bad_amount'; end if;
  insert into credit_ledger(user_id, delta, bucket, reason, ref, expires_at)
  values (p_user, p_n, p_bucket, 'grant', p_ref, p_expires)
  on conflict (ref) do nothing
  returning id into v_id;
  return v_id is not null;
end $$;
revoke execute on function public.grant_credits(uuid, int, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.grant_credits(uuid, int, text, text, timestamptz) to service_role;

create function public.credit_balance(p_user uuid)
returns table(bucket text, remaining int)
language sql stable security definer set search_path = public as $$
  select g.bucket, (g.delta + coalesce(sum(c.delta), 0))::int
  from credit_ledger g
  left join credit_ledger c on c.grant_id = g.id
  where g.user_id = p_user and g.grant_id is null
    and (g.expires_at is null or g.expires_at > now())
  group by g.id, g.bucket, g.delta
$$;
revoke execute on function public.credit_balance(uuid) from public, anon, authenticated;
grant execute on function public.credit_balance(uuid) to service_role;

create function public.reserve_video(p_user uuid, p_video uuid, p_allow_trial boolean)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_blocked timestamptz;
  v_bucket text;
  v_grant bigint;
begin
  select blocked_at into v_blocked from profiles where id = p_user for update;
  if not found then raise exception 'no_profile'; end if;
  if v_blocked is not null then raise exception 'blocked'; end if;

  -- a refunded video id must never be reused for a free reservation
  if exists (select 1 from credit_ledger where ref = 'refund:' || p_video) then raise exception 'already_refunded'; end if;
  select bucket into v_bucket from credit_ledger where ref = 'video:' || p_video;
  if found then return v_bucket; end if;

  select g.id, g.bucket into v_grant, v_bucket
  from credit_ledger g
  where g.user_id = p_user and g.grant_id is null
    and (g.expires_at is null or g.expires_at > now())
    and (p_allow_trial or g.bucket <> 'trial')
    and g.delta + coalesce((select sum(c.delta) from credit_ledger c where c.grant_id = g.id), 0) > 0
  order by case g.bucket when 'plan' then 0 when 'referral' then 1 when 'pack' then 2 else 3 end,
           g.expires_at asc nulls last, g.id
  limit 1;
  if v_grant is null then raise exception 'no_credits'; end if;

  insert into credit_ledger(user_id, delta, bucket, reason, ref, grant_id)
  values (p_user, -1, v_bucket, 'video', 'video:' || p_video, v_grant);
  return v_bucket;
end $$;
revoke execute on function public.reserve_video(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.reserve_video(uuid, uuid, boolean) to service_role;

create function public.refund_video(p_video uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  s credit_ledger;
  v_id bigint;
begin
  select * into s from credit_ledger where ref = 'video:' || p_video;
  if not found then return false; end if;
  insert into credit_ledger(user_id, delta, bucket, reason, ref, grant_id)
  values (s.user_id, 1, s.bucket, 'refund', 'refund:' || p_video, s.grant_id)
  on conflict (ref) do nothing
  returning id into v_id;
  return v_id is not null;
end $$;
revoke execute on function public.refund_video(uuid) from public, anon, authenticated;
grant execute on function public.refund_video(uuid) to service_role;

create function public.claim_trial(p_user uuid, p_email_hash text, p_install_hash text, p_universe text, p_ip24_day_hash text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_used timestamptz;
  v_blocked timestamptz;
begin
  select trial_used_at, blocked_at into v_used, v_blocked from profiles where id = p_user for update;
  if not found or v_used is not null or v_blocked is not null then return false; end if;

  if exists (
    select 1 from trial_claims
    where (kind, value_hash) in (('email', p_email_hash), ('install', p_install_hash), ('universe', p_universe))
  ) then return false; end if;

  if (select count(*) from trial_claims
      where kind = 'ip24' and value_hash = p_ip24_day_hash and created_at > now() - interval '24 hours') >= 3
  then return false; end if;

  insert into trial_claims(kind, value_hash) values
    ('email', p_email_hash), ('install', p_install_hash), ('universe', p_universe), ('ip24', p_ip24_day_hash);
  update profiles set trial_used_at = now() where id = p_user;
  perform grant_credits(p_user, 1, 'trial', 'trial:' || p_user, null);
  return true;
end $$;
revoke execute on function public.claim_trial(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_trial(uuid, text, text, text, text) to service_role;

create function public.storage_used(p_user uuid)
returns bigint language plpgsql security definer set search_path = public as $$
begin
  return (select coalesce(sum(bytes), 0)::bigint from videos
          where user_id = p_user and status not in ('failed','refunded','rejected'));
end $$;
revoke execute on function public.storage_used(uuid) from public, anon, authenticated;
grant execute on function public.storage_used(uuid) to service_role;
