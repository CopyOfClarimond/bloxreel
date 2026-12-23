-- Third security review, 2026-12-23.

-- ---------- who has paid ----------
-- Users with a payment that was not given back. p_bought = only real payments; else also videos given by hand.
-- Not counted: free videos, a video that came back ('refund'), and grants whose payment was refunded or charged back.
create function public.paying_users(p_users uuid[], p_bought boolean default false) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct g.user_id from credit_ledger g
  where g.user_id = any(p_users) and g.grant_id is null and g.bucket <> 'trial' and g.reason is distinct from 'refund'
    and (not p_bought or g.ref like 'paddle:%')
    and not exists (select 1 from billing_events
      where event_id in ('refunded:' || split_part(g.ref, ':', 2), 'refunded:' || split_part(g.reason, ':', 2)))
    and not exists (select 1 from subscriptions
      where paddle_subscription_id = split_part(g.ref, ':', 2) and refunded_at >= g.created_at)
$$;
revoke execute on function public.paying_users(uuid[], boolean) from public, anon, authenticated;
grant execute on function public.paying_users(uuid[], boolean) to service_role;

-- As in 20261222120000, with paying_users.
create or replace function public.ai_left(p_user uuid, p_caps jsonb) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare
  v_plan text;
  v_from timestamptz;
begin
  select n.plan, n.month_start into v_plan, v_from from plan_now(p_user) n;
  if v_plan is null then
    v_from := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
    v_plan := case when exists (select 1 from paying_users(array[p_user])) then 'none' else 'free' end;
  end if;
  return coalesce((p_caps->>v_plan)::numeric, 0)
    + coalesce((p_caps->>'pack')::numeric, 0) * greatest(0, (select -coalesce(sum(delta), 0) from credit_ledger
        where user_id = p_user and bucket = 'pack' and grant_id is not null and created_at >= v_from))
    - (select coalesce(sum(cost_usd), 0) from ai_usage where user_id = p_user and created_at >= v_from);
end $$;

-- As in 20261218000000, with paying_users.
create or replace function public.stale_socials() returns table(id uuid, user_id uuid, zernio_account_id text)
language sql stable security definer set search_path = public as $$
  select a.id, a.user_id, a.zernio_account_id from social_accounts a
  where (a.platform = 'youtube' and a.dead_since < now() - interval '21 days')
     or (a.created_at < now() - interval '7 days'
         and a.user_id not in (select paying_users(array(select s.user_id from social_accounts s))))
$$;

-- ---------- refunds ----------
-- As in 20261223000000, but only a video with a recipe outlives its month. Clips or a started upload were enough before, and
-- those can be faked: unused videos could be moved to the next month, again and again.
create or replace function public.refund_video(p_video uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  s credit_ledger;
  g credit_ledger;
  v_grant bigint;
  v_id bigint;
begin
  select * into s from credit_ledger where ref = 'video:' || p_video;
  if not found then return false; end if;
  v_grant := s.grant_id;

  select * into g from credit_ledger where id = s.grant_id;
  if g.expires_at <= now()
     and exists (select 1 from videos where id = p_video and recipe is not null)
     and not exists (select 1 from billing_events
       where event_id in ('refunded:' || split_part(g.ref, ':', 2), 'refunded:' || split_part(g.reason, ':', 2)))
     and not exists (select 1 from subscriptions
       where paddle_subscription_id = split_part(g.ref, ':', 2) and refunded_at >= g.created_at) then
    select id into v_grant from credit_ledger
      where user_id = s.user_id and bucket = 'plan' and grant_id is null and expires_at > now()
      order by expires_at desc, id desc limit 1;
    if v_grant is null then
      insert into credit_ledger(user_id, delta, bucket, reason, ref, expires_at)
      values (s.user_id, 1, 'referral', 'refund', 'refund:' || p_video, now() + interval '35 days')
      on conflict (ref) do nothing
      returning id into v_id;
      return v_id is not null;
    end if;
  end if;

  insert into credit_ledger(user_id, delta, bucket, reason, ref, grant_id)
  values (s.user_id, 1, s.bucket, 'refund', 'refund:' || p_video, v_grant)
  on conflict (ref) do nothing
  returning id into v_id;
  return v_id is not null;
end $$;
