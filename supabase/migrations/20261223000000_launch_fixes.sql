-- Launch fixes.

-- ---------- social accounts ----------
-- The last (re)connect: a "disconnected" webhook older than this says nothing about the account any more.
alter table public.social_accounts add column connected_at timestamptz not null default now();
update public.social_accounts set connected_at = created_at;

-- ---------- refunds ----------
-- As in 20261211000000, plus: a plan's videos expire with their month. A video that got past plain reservation (recipe, clips or a
-- later status) and is refunded after that goes on the running plan grant, or without one on its own grant for 35 days. A video that
-- was only reserved goes back where it was: unused videos do not roll over. Still one refund per video (ref), and money that was
-- paid back stays gone.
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
     and (exists (select 1 from videos where id = p_video and (recipe is not null or status not in ('reserved', 'failed')))
       or exists (select 1 from moments where video_id = p_video))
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
revoke execute on function public.refund_video(uuid) from public, anon, authenticated;
grant execute on function public.refund_video(uuid) to service_role;
