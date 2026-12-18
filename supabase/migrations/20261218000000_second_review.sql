-- Second security and privacy review (docs/SECURITY-AUDIT.md, "Second reviewer").

-- ---------- billing ----------
alter table public.subscriptions
  add column resumes_at timestamptz,  -- paused, or about to be: the day it charges again
  add column refunded_at timestamptz; -- last full refund or chargeback

-- ---------- optional mail ----------
-- The token sits in every unsubscribe link: unguessable, one per user, and it can do nothing else.
alter table public.profiles
  add column emails_off_at timestamptz,
  add column email_token uuid not null default gen_random_uuid();
create unique index profiles_email_token on public.profiles(email_token);

-- ---------- AI budget ----------
create index ai_usage_holds on public.ai_usage(created_at) where provider = 'hold';

-- As in 20261217000000, plus: a booking whose call crashed is dropped after 15 minutes (a call runs 5 at most, and what it
-- really cost is stored as it goes). Before, two crashes used up a video's budget and five a free user's whole month.
create or replace function public.ai_hold(p_user uuid, p_video uuid, p_hold numeric, p_video_cap numeric, p_user_cap numeric, p_free_cap numeric, p_day_cap numeric)
returns table(hold_id bigint, left_usd numeric) language plpgsql security definer set search_path = public as $$
declare v_month numeric := p_user_cap;
begin
  perform 1 from profiles where id = p_user and blocked_at is null and deleted_at is null for update;
  if not found then return; end if;
  delete from ai_usage where id in (
    select id from ai_usage where provider = 'hold' and created_at < now() - interval '15 minutes' for update skip locked);
  if not exists (select 1 from credit_ledger where user_id = p_user and grant_id is null and bucket <> 'trial') then
    v_month := least(p_user_cap, p_free_cap);
  end if;
  if ai_spend_since(date_trunc('day', now() at time zone 'UTC') at time zone 'UTC') >= p_day_cap then return; end if;
  left_usd := least(
    p_video_cap - (select coalesce(sum(cost_usd), 0) from ai_usage where video_id = p_video),
    v_month - (select coalesce(sum(cost_usd), 0) from ai_usage
               where user_id = p_user and created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'));
  if left_usd <= 0 then return; end if;
  insert into ai_usage(user_id, video_id, provider, model, cost_usd)
  values (p_user, p_video, 'hold', 'hold', least(p_hold, left_usd)) returning id into hold_id;
  return next;
end $$;

-- ---------- refunds ----------
-- The recipe is out, or being written right now (a booking bigger than a Director step): asking for a refund during those minutes
-- gave the credit back and the recipe still arrived.
create function public.recipe_is_out(v public.videos) returns boolean
language sql stable security definer set search_path = public as $$
  select v.recipe is not null or exists (
    select 1 from ai_usage where video_id = v.id and provider = 'hold' and cost_usd > 0.05 and created_at > now() - interval '15 minutes')
$$;
revoke execute on function public.recipe_is_out(public.videos) from public, anon, authenticated;
grant execute on function public.recipe_is_out(public.videos) to service_role;

-- As in 20261216000000, with recipe_is_out.
create or replace function public.close_video(p_video uuid, p_from text[], p_to text, p_error text, p_cap int)
returns text language plpgsql security definer set search_path = public as $$
declare
  v videos;
  v_capped boolean := false;
begin
  select * into v from videos where id = p_video for update;
  if not found then return 'not_found'; end if;
  if not (v.status = any(p_from)) then return 'bad_status'; end if;

  if p_cap is not null and recipe_is_out(v) and not v.is_trial
     and not exists (select 1 from credit_ledger where ref = 'refund:' || p_video) then
    perform 1 from profiles where id = v.user_id for update; -- two refunds at once must not both see room
    v_capped := (select count(*) from audit_log
                 where user_id = v.user_id and action = 'refund_after_recipe' and at > now() - interval '24 hours') >= p_cap;
    insert into audit_log(user_id, action, meta)
    values (v.user_id, case when v_capped then 'refund_refused' else 'refund_after_recipe' end, jsonb_build_object('videoId', p_video));
  end if;

  if v_capped and p_to = 'refunded' then return 'capped'; end if; -- the video stays usable: the upload can still finish
  if not v_capped then perform refund_video(p_video); end if;
  update videos set status = p_to, updated_at = now(),
    error = case when v_capped then 'Daily refund limit reached' else coalesce(p_error, error) end
  where id = p_video;
  return case when v_capped then 'capped' else 'ok' end;
end $$;

-- As in 20261216000000, with recipe_is_out.
create or replace function public.remove_game(p_user uuid, p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform 1 from games where id = p_game and user_id = p_user for update;
  if not found then return; end if;
  perform 1 from posts p join videos v on v.id = p.video_id where v.game_id = p_game for update of p;
  if exists (select 1 from posts p join videos v on v.id = p.video_id where v.game_id = p_game and p.status = 'publishing') then
    raise exception 'posting_now';
  end if;
  -- after the recipe is out the refund cap applies, so those credits are not returned here
  perform refund_video(v.id) from videos v where v.game_id = p_game and v.status in ('reserved','recording','uploading') and not recipe_is_out(v);
  delete from games where id = p_game;
end $$;

-- As in 20261216000000, plus: no more monthly videos for a year that was refunded.
create or replace function public.grant_yearly_credits(p_cheap int, p_pro int)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  insert into credit_ledger(user_id, delta, bucket, reason, ref, expires_at)
  select s.user_id, case s.plan when 'pro' then p_pro else p_cheap end, 'plan', 'grant',
         'year:' || s.paddle_subscription_id || ':' || to_char(w.start_at at time zone 'UTC', 'YYYY-MM-DD'),
         least(w.end_at, s.current_period_end)
  from subscriptions s
  cross join lateral (
    select k, s.current_period_start + make_interval(months => k) as start_at, s.current_period_start + make_interval(months => k + 1) as end_at
    from generate_series(0, 11) k
    where s.current_period_start + make_interval(months => k) <= now()
    order by k desc limit 1
  ) w
  where s.status = 'active' and s.billing_interval = 'year' and s.plan is not null and s.current_period_end > now()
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

-- ---------- free video ----------
-- As in the first migration, plus a lock per network: several accounts in the same instant all saw room under the cap of 3.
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
  perform grant_credits(p_user, 1, 'trial', 'trial:' || p_user, null);
  return true;
end $$;

-- ---------- platform data ----------
-- YouTube: gone within 7 days of a disconnect here or a deletion request, within 30 when access was taken back at Google
-- (https://developers.google.com/youtube/terms/developer-policies, III.D.2.c and III.E.4.g). We do the first two at once, for every platform.
alter table public.social_accounts add column dead_since timestamptz;
update public.social_accounts set dead_since = now() where status <> 'active';

create function public.mark_dead_since() returns trigger language plpgsql set search_path = public as $$
begin
  new.dead_since := case when new.status = 'active' then null else coalesce(old.dead_since, now()) end;
  return new;
end $$;
revoke execute on function public.mark_dead_since() from public, anon, authenticated;
create trigger social_accounts_dead_since before update of status on public.social_accounts
  for each row execute function public.mark_dead_since();

-- Removes the numbers of these posts and what was learned from them. A lesson stays only when other posts prove it too and its
-- text holds no number; the link to these posts is taken out of it.
create function public.forget_stats(p_posts uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_ids text[] := p_posts::text[];
begin
  if coalesce(cardinality(p_posts), 0) = 0 then return; end if;
  -- A study that read these numbers a moment ago must not save: save_study compares this value.
  update games set studied_at = coalesce(studied_at + interval '1 microsecond', now())
  where id in (select v.game_id from posts p join videos v on v.id = p.video_id where p.id = any(p_posts));

  delete from post_stats where post_id = any(p_posts);
  update posts set drops = null where id = any(p_posts) and drops is not null;

  delete from lessons l
  where l.user_id in (select user_id from posts where id = any(p_posts))
    and exists (select 1 from jsonb_path_query(l.evidence, '$[*]') e where e->'postIds' ?| v_ids)
    and (l.source = 'stats' or l.text ~ '[0-9]'
         or not exists (select 1 from jsonb_path_query(l.evidence, '$[*]') e where (e->'postIds') - v_ids <> '[]'));
  update lessons l set evidence = (
    select jsonb_agg(case when e->'postIds' ?| v_ids then jsonb_build_object('videoId', e->'videoId', 'postIds', (e->'postIds') - v_ids) else e end)
    from jsonb_path_query(l.evidence, '$[*]') e where (e->'postIds') - v_ids <> '[]')
  where l.user_id in (select user_id from posts where id = any(p_posts))
    and exists (select 1 from jsonb_path_query(l.evidence, '$[*]') e where e->'postIds' ?| v_ids);
end $$;
revoke execute on function public.forget_stats(uuid[]) from public, anon, authenticated;
grant execute on function public.forget_stats(uuid[]) to service_role;

-- Removes connected accounts with their stats. Scheduled posts wait for a new login. Returns how many accounts went.
create function public.disconnect_socials(p_user uuid, p_accounts uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  perform forget_stats(array(select id from posts where user_id = p_user and social_account_id = any(p_accounts)));
  update posts set status = 'needs_reconnect', last_error = 'social account disconnected', updated_at = now()
  where user_id = p_user and social_account_id = any(p_accounts) and status = 'scheduled';
  delete from social_accounts where user_id = p_user and id = any(p_accounts);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.disconnect_socials(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.disconnect_socials(uuid, uuid[]) to service_role;

-- Stats whose account is gone: from disconnects before this migration, or saved by a stats run that was busy during one.
create function public.forget_orphan_stats() returns void
language sql security definer set search_path = public as $$
  select forget_stats(array(select p.id from posts p where p.social_account_id is null
    and (p.drops is not null or exists (select 1 from post_stats t where t.post_id = p.id))))
$$;
revoke execute on function public.forget_orphan_stats() from public, anon, authenticated;
grant execute on function public.forget_orphan_stats() to service_role;
select public.forget_orphan_stats();

-- Accounts the daily job disconnects: YouTube logins dead for 3 weeks (Google allows 30 days), and accounts of people who never had
-- a paid or granted video (connecting needs one now; each account costs us money every month).
create function public.stale_socials() returns table(id uuid, user_id uuid, zernio_account_id text)
language sql stable security definer set search_path = public as $$
  select a.id, a.user_id, a.zernio_account_id from social_accounts a
  where (a.platform = 'youtube' and a.dead_since < now() - interval '21 days')
     or (a.created_at < now() - interval '7 days'
         and not exists (select 1 from credit_ledger g where g.user_id = a.user_id and g.grant_id is null and g.bucket <> 'trial'))
$$;
revoke execute on function public.stale_socials() from public, anon, authenticated;
grant execute on function public.stale_socials() to service_role;
