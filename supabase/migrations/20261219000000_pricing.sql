-- The price table of 2026-12-12: Studio plan, 3 free videos, games per plan, social sets, AI intros and AI budget per plan.
-- The numbers come from packages/shared/src/plans.ts as arguments; the two that stay here (3 free videos, 2 sets) are pinned by packages/db/test/pricing.test.ts.

-- ---------- plans ----------
alter table public.subscriptions drop constraint subscriptions_plan_check;
alter table public.subscriptions add constraint subscriptions_plan_check check (plan in ('cheap','pro','studio'));

-- The running plan and the start of its current month; a yearly plan has twelve of them per payment.
create function public.plan_now(p_user uuid) returns table(plan text, month_start timestamptz)
language sql stable security definer set search_path = public as $$
  select s.plan, coalesce((
      select max(s.current_period_start + make_interval(months => k)) from generate_series(0, 11) k
      where (k = 0 or s.billing_interval = 'year') and s.current_period_start + make_interval(months => k) <= now()
    ), date_trunc('month', now() at time zone 'UTC') at time zone 'UTC')
  from subscriptions s
  where s.user_id = p_user and s.plan is not null and s.status in ('active','past_due')
  order by s.updated_at desc limit 1
$$;
revoke execute on function public.plan_now(uuid) from public, anon, authenticated;
grant execute on function public.plan_now(uuid) to service_role;

-- As in 20261218000000, with one number per plan: {"cheap": 30, "pro": 60, "studio": 120}.
drop function public.grant_yearly_credits(int, int);
create function public.grant_yearly_credits(p_videos jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  insert into credit_ledger(user_id, delta, bucket, reason, ref, expires_at)
  select s.user_id, (p_videos->>s.plan)::int, 'plan', 'grant',
         'year:' || s.paddle_subscription_id || ':' || to_char(w.start_at at time zone 'UTC', 'YYYY-MM-DD'),
         least(w.end_at, s.current_period_end)
  from subscriptions s
  cross join lateral (
    select k, s.current_period_start + make_interval(months => k) as start_at, s.current_period_start + make_interval(months => k + 1) as end_at
    from generate_series(0, 11) k
    where s.current_period_start + make_interval(months => k) <= now()
    order by k desc limit 1
  ) w
  where s.status = 'active' and s.billing_interval = 'year' and p_videos ? s.plan and s.current_period_end > now()
    and (s.refunded_at is null or s.refunded_at < s.current_period_start)
    and (w.k > 0 or w.start_at < now() - interval '1 hour')
    and not exists (
      select 1 from credit_ledger g
      where g.user_id = s.user_id and g.bucket = 'plan' and g.grant_id is null and g.created_at >= w.start_at - interval '1 hour'
    )
  on conflict (ref) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.grant_yearly_credits(jsonb) from public, anon, authenticated;
grant execute on function public.grant_yearly_credits(jsonb) to service_role;

-- A paid switch to a bigger plan: the extra videos for the days left of this month, like the price. Once per plan and month, so
-- switching back and forth earns nothing. Returns how many were added. p_reason names the payment, so a refund finds them.
create function public.grant_upgrade_credits(p_user uuid, p_sub text, p_plan text, p_videos int, p_reason text)
returns int language plpgsql security definer set search_path = public as $$
declare
  s subscriptions;
  v_start timestamptz;
  v_end timestamptz;
  v_n int;
begin
  perform 1 from profiles where id = p_user for update;
  select * into s from subscriptions where paddle_subscription_id = p_sub and user_id = p_user;
  if not found or s.current_period_start is null or s.current_period_end <= now() then return 0; end if;
  select s.current_period_start + make_interval(months => k),
         least(case when s.billing_interval = 'year' then s.current_period_start + make_interval(months => k + 1) end, s.current_period_end)
  into v_start, v_end
  from generate_series(0, 11) k
  where (k = 0 or s.billing_interval = 'year') and s.current_period_start + make_interval(months => k) <= now()
  order by k desc limit 1;
  if v_end is null or v_end <= now() then return 0; end if;

  select ceil((p_videos - coalesce(sum(delta), 0)) * extract(epoch from v_end - now()) / extract(epoch from v_end - v_start))::int into v_n
  from credit_ledger where user_id = p_user and bucket = 'plan' and grant_id is null and created_at >= v_start - interval '1 hour';
  if v_n <= 0 then return 0; end if;
  insert into credit_ledger(user_id, delta, bucket, reason, ref, expires_at)
  values (p_user, v_n, 'plan', p_reason, 'up:' || p_sub || ':' || p_plan || ':' || to_char(v_start at time zone 'UTC', 'YYYY-MM-DD'), v_end)
  on conflict (ref) do nothing;
  return case when found then v_n else 0 end;
end $$;
revoke execute on function public.grant_upgrade_credits(uuid, text, text, int, text) from public, anon, authenticated;
grant execute on function public.grant_upgrade_credits(uuid, text, text, int, text) to service_role;

-- ---------- 3 free videos ----------
-- As in 20261218000000, with 3 videos per claim. Still one claim per user, inbox, PC and game, and 3 claims per network a day:
-- the claim is made once, so the same person uses all three on the same PC and game.
create or replace function public.claim_trial(p_user uuid, p_email_hash text, p_install_hash text, p_universe text, p_ip24_day_hash text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_used timestamptz;
  v_blocked timestamptz;
begin
  select trial_used_at, blocked_at into v_used, v_blocked from profiles where id = p_user for update;
  if not found or v_used is not null or v_blocked is not null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_ip24_day_hash, 0));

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
  perform grant_credits(p_user, 3, 'trial', 'trial:' || p_user, null);
  return true;
end $$;

-- People who already had their one free video get the other two, unless they bought or were given videos since.
insert into public.credit_ledger(user_id, delta, bucket, reason, ref)
select g.user_id, 2, 'trial', 'grant', 'trial2:' || g.user_id
from public.credit_ledger g join public.profiles p on p.id = g.user_id
where g.ref = 'trial:' || g.user_id and g.delta = 1 and p.deleted_at is null and p.blocked_at is null
  and not exists (select 1 from public.credit_ledger x where x.user_id = g.user_id and x.grant_id is null and x.bucket <> 'trial')
on conflict (ref) do nothing;

-- ---------- AI budget per plan ----------
-- What is left this month. p_caps: {"free": 2, "none": 3, "cheap": 3, "pro": 8, "studio": 16}; free = never had a paid or granted video,
-- none = had one, but no plan is running. A plan's month starts on its billing day, when its videos arrive.
create function public.ai_left(p_user uuid, p_caps jsonb) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare
  v_plan text;
  v_from timestamptz;
begin
  select n.plan, n.month_start into v_plan, v_from from plan_now(p_user) n;
  if v_plan is null then
    v_from := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
    v_plan := case when exists (select 1 from credit_ledger where user_id = p_user and grant_id is null and bucket <> 'trial') then 'none' else 'free' end;
  end if;
  return coalesce((p_caps->>v_plan)::numeric, 0)
    - (select coalesce(sum(cost_usd), 0) from ai_usage where user_id = p_user and created_at >= v_from);
end $$;
revoke execute on function public.ai_left(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ai_left(uuid, jsonb) to service_role;

-- As in 20261218000000, with ai_left instead of one cap for everybody.
drop function public.ai_hold(uuid, uuid, numeric, numeric, numeric, numeric, numeric);
create function public.ai_hold(p_user uuid, p_video uuid, p_hold numeric, p_video_cap numeric, p_caps jsonb, p_day_cap numeric)
returns table(hold_id bigint, left_usd numeric) language plpgsql security definer set search_path = public as $$
begin
  perform 1 from profiles where id = p_user and blocked_at is null and deleted_at is null for update;
  if not found then return; end if;
  delete from ai_usage where id in (
    select id from ai_usage where provider = 'hold' and created_at < now() - interval '15 minutes' for update skip locked);
  if ai_spend_since(date_trunc('day', now() at time zone 'UTC') at time zone 'UTC') >= p_day_cap then return; end if;
  left_usd := least(p_video_cap - (select coalesce(sum(cost_usd), 0) from ai_usage where video_id = p_video), ai_left(p_user, p_caps));
  if left_usd <= 0 then return; end if;
  insert into ai_usage(user_id, video_id, provider, model, cost_usd)
  values (p_user, p_video, 'hold', 'hold', least(p_hold, left_usd)) returning id into hold_id;
  return next;
end $$;
revoke execute on function public.ai_hold(uuid, uuid, numeric, numeric, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.ai_hold(uuid, uuid, numeric, numeric, jsonb, numeric) to service_role;

-- ---------- AI intros per plan ----------
-- As in 20261216980000, with a quota and a spacing per plan: {"pro": {"n": 3, "every": 10}, "studio": {"n": 6, "every": 10}}. A plan that is not listed gets none.
drop function public.claim_ai_intro(uuid, int, int);
create function public.claim_ai_intro(p_video uuid, p_quotas jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v videos;
  v_from timestamptz;
  v_quota jsonb;
  v_id uuid;
begin
  select * into v from videos where id = p_video;
  if not found or v.is_trial or v.status <> 'ready' or v.recipe is null then return null; end if;
  perform 1 from profiles where id = v.user_id and blocked_at is null and deleted_at is null for update;
  if not found then return null; end if;
  if exists (select 1 from games where id = v.game_id and profile #>> '{contentSettings,allowAi}' = 'false') then return null; end if;

  select p_quotas->n.plan, n.month_start into v_quota, v_from from plan_now(v.user_id) n;
  if v_quota is null then return null; end if;

  -- A pending row older than an hour belongs to a run that died.
  if (select count(*) from ai_jobs where user_id = v.user_id and created_at >= v_from
        and (status = 'completed' or (status = 'pending' and created_at > now() - interval '1 hour'))) >= (v_quota->>'n')::int then return null; end if;
  if exists (
    select 1 from (
      select id from videos
      where user_id = v.user_id and id <> v.id and not is_trial and status in ('ready','awaiting_approval','approved','posted','rejected')
      order by created_at desc limit greatest((v_quota->>'every')::int - 1, 0)
    ) last join ai_jobs j on j.video_id = last.id
    where j.status = 'completed' or (j.status = 'pending' and j.created_at > now() - interval '1 hour')
  ) then return null; end if;

  insert into ai_jobs(user_id, video_id, provider) values (v.user_id, v.id, 'higgsfield')
  on conflict (video_id) do nothing returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.claim_ai_intro(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.claim_ai_intro(uuid, jsonb) to service_role;

-- Length of the title in front of the video (intro template). The learning loop shifts its timeline by it. AI intros keep using has_ai.
alter table public.videos add column intro_s real;

-- ---------- social sets ----------
-- A set is one account per platform. Every plan has set 1, Studio also set 2; each game posts to one of them.
alter table public.social_accounts add column set_no smallint not null default 1 check (set_no in (1, 2));
grant select (set_no) on public.social_accounts to authenticated;
alter table public.game_post_settings add column social_set smallint not null default 1 check (social_set in (1, 2));

-- Posting always used the newest account of a platform, so that one keeps the place.
update public.social_accounts a set status = 'needs_reconnect'
where a.status = 'active' and exists (
  select 1 from public.social_accounts b
  where b.user_id = a.user_id and b.platform = a.platform and b.status = 'active' and (b.created_at, b.id) > (a.created_at, a.id));
create unique index social_accounts_one_per_set on public.social_accounts(user_id, platform, set_no) where status = 'active';

-- A paused plan keeps its sets: its scheduled posts still go out.
create function public.social_sets(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from subscriptions where user_id = p_user and plan = 'studio' and status in ('active','past_due','paused')) then 2 else 1 end
$$;
revoke execute on function public.social_sets(uuid) from public, anon, authenticated;
grant execute on function public.social_sets(uuid) to service_role;

-- As in 20261216000000, with the accounts of the game's set. Also raises set_locked: the plan no longer has that set. Never falls back
-- to the other set: that would post on the wrong channel.
create or replace function public.approve_videos(p_user uuid, p_items jsonb, p_tiktok jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  it record;
  acc record;
  v videos;
  v_game games;
  v_set game_post_settings;
  v_opts jsonb;
  v_text text;
  v_rows int;
  v_total int;
begin
  for it in select * from jsonb_to_recordset(p_items) as x("videoId" uuid, "slotAt" timestamptz) order by "videoId" loop
    select * into v from videos where id = it."videoId" and user_id = p_user for update;
    if not found then raise exception 'not_waiting'; end if;
    if v.status = 'approved' then continue; end if;
    if v.status <> 'awaiting_approval' then raise exception 'not_waiting'; end if;

    select * into v_game from games where id = v.game_id for update; -- one slot decision at a time per game
    if exists (
      select 1 from posts p join videos w on w.id = p.video_id
      where w.game_id = v.game_id and w.id <> v.id and p.status in ('scheduled','publishing','published')
        and date_trunc('minute', p.slot_at) = date_trunc('minute', it."slotAt")
    ) then raise exception 'slot_taken'; end if;

    select * into v_set from game_post_settings where game_id = v.game_id;
    if coalesce(v_set.social_set, 1) > social_sets(p_user) then raise exception 'set_locked'; end if;
    v_text := concat_ws(' ', nullif(v.recipe->>'hookText', ''), v_game.name);
    v_total := 0;
    for acc in
      select platform, id from social_accounts
      where user_id = p_user and status = 'active' and set_no = coalesce(v_set.social_set, 1)
        and platform = any(coalesce(v_set.platforms, '{youtube,tiktok,instagram}'))
      order by platform
    loop
      v_opts := '{}';
      if acc.platform = 'tiktok' then
        v_opts := coalesce(p_tiktok, v_set.tiktok, '{}');
        -- the only level Zernio can post with
        if coalesce(v_opts->>'privacy', '') <> 'PUBLIC_TO_EVERYONE' then
          raise exception 'tiktok_privacy';
        end if;
      end if;
      -- A platform switched on after the drafts were made gets a copy of a sibling's text.
      insert into posts(user_id, video_id, platform, title, caption, hashtags)
      select p_user, v.id, acc.platform, left(coalesce(s.title, s.caption, v_text), 100), coalesce(s.caption, v_text), coalesce(s.hashtags, '{}')
      from (select 1) one left join lateral (select title, caption, hashtags from posts where video_id = v.id order by title nulls last limit 1) s on true
      on conflict (video_id, platform) do nothing;
      update posts set status = 'scheduled', slot_at = it."slotAt", social_account_id = acc.id, platform_opts = v_opts,
        attempts = 0, last_error = null, updated_at = now()
      where video_id = v.id and platform = acc.platform and status in ('draft','failed','needs_reconnect','cancelled');
      get diagnostics v_rows = row_count;
      v_total := v_total + v_rows;
    end loop;
    if v_total = 0 then raise exception 'no_accounts'; end if;
    update videos set status = 'approved', updated_at = now() where id = v.id;
  end loop;
end $$;

-- As in 20261216000000: "post now" uses the accounts of the game's set.
create or replace function public.set_slots(p_user uuid, p_items jsonb, p_retry boolean)
returns void language plpgsql security definer set search_path = public as $$
declare it record;
begin
  for it in select * from jsonb_to_recordset(p_items) as x("videoId" uuid, "slotAt" timestamptz) order by "videoId" loop
    if it."slotAt" is null or it."slotAt" > now() + interval '367 days' then raise exception 'bad_slot'; end if;
    perform 1 from posts where video_id = it."videoId" and user_id = p_user for update;
    if p_retry then
      update posts p set status = 'scheduled', slot_at = greatest(it."slotAt", now()), social_account_id = a.id,
        attempts = 0, last_error = null, updated_at = now()
      from social_accounts a
      where p.video_id = it."videoId" and p.user_id = p_user and a.user_id = p_user and a.platform = p.platform and a.status = 'active'
        and a.set_no = coalesce((select g.social_set from game_post_settings g join videos v on v.game_id = g.game_id where v.id = it."videoId"), 1)
        and a.set_no <= social_sets(p_user)
        and p.status in ('scheduled','failed','needs_reconnect');
    else
      update posts set slot_at = greatest(it."slotAt", now()), updated_at = now()
      where video_id = it."videoId" and user_id = p_user and status = 'scheduled';
    end if;
    if not found then
      if exists (select 1 from posts where video_id = it."videoId" and user_id = p_user and status in ('publishing','published')) then raise exception 'posting_now'; end if;
      if p_retry and exists (select 1 from posts where video_id = it."videoId" and user_id = p_user and status in ('scheduled','failed','needs_reconnect')) then raise exception 'no_accounts'; end if;
      raise exception 'not_scheduled';
    end if;
  end loop;
end $$;

-- ---------- games per plan ----------
-- Counts and adds in one step, so two tabs cannot both take the last place. Raises: game_limit | already_added.
create function public.add_game(p_user uuid, p_universe bigint, p_place bigint, p_name text, p_timezone text, p_max int)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_platforms text[];
begin
  perform 1 from profiles where id = p_user for update;
  if not found then raise exception 'no_profile'; end if;
  if exists (select 1 from games where user_id = p_user and universe_id = p_universe) then raise exception 'already_added'; end if;
  if (select count(*) from games where user_id = p_user) >= p_max then raise exception 'game_limit'; end if;
  insert into games(user_id, universe_id, place_id, name, ownership_confirmed_at)
  values (p_user, p_universe, p_place, p_name, now()) returning id into v_id;
  select array_agg(platform) into v_platforms from social_accounts where user_id = p_user and status = 'active' and set_no = 1;
  insert into game_post_settings(game_id, user_id, platforms, timezone)
  values (v_id, p_user, coalesce(v_platforms, '{youtube,tiktok,instagram}'), p_timezone);
  return v_id;
end $$;
revoke execute on function public.add_game(uuid, bigint, bigint, text, text, int) from public, anon, authenticated;
grant execute on function public.add_game(uuid, bigint, bigint, text, text, int) to service_role;
