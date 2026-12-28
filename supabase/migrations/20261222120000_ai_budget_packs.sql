-- As in 20261219000000, plus "pack": every pack video used in this period adds its own AI money. Without it a pack bought on top of
-- a full plan got no AI stories. p_caps: {"free": 2, ..., "pack": 0.4}. A refunded video takes its share back.
create or replace function public.ai_left(p_user uuid, p_caps jsonb) returns numeric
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
    + coalesce((p_caps->>'pack')::numeric, 0) * greatest(0, (select -coalesce(sum(delta), 0) from credit_ledger
        where user_id = p_user and bucket = 'pack' and grant_id is not null and created_at >= v_from))
    - (select coalesce(sum(cost_usd), 0) from ai_usage where user_id = p_user and created_at >= v_from);
end $$;
revoke execute on function public.ai_left(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ai_left(uuid, jsonb) to service_role;
