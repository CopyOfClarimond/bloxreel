-- Security audit 2026-12-16 (docs/SECURITY-AUDIT.md).

-- Supabase hands every new table, sequence and function to anon and authenticated. From here on a forgotten revoke is not a hole.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges revoke execute on functions from public; -- the built-in default can only be taken away globally
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- The step counter of /api/agent/step reads this on every call; audit_log only grows.
create index audit_log_agent_steps on public.audit_log((meta->>'videoId')) where action = 'agent_step';

-- Rate limits that survive without Upstash: one counter per key and window, shared by all server instances.
create table public.rate_hits (
  key text primary key,
  n bigint not null,
  resets_at timestamptz not null
);
alter table public.rate_hits enable row level security;
revoke all on public.rate_hits from anon, authenticated;
grant all on public.rate_hits to service_role;

-- Counts p_n against the key. Returns 0 when allowed, else the seconds until the window resets (a refused call is not counted).
create function public.rate_hit(p_key text, p_n int, p_max int, p_window_s int)
returns int language plpgsql security definer set search_path = public as $$
declare r rate_hits;
begin
  if random() < 0.01 then delete from rate_hits where resets_at < now() - interval '1 day'; end if;
  insert into rate_hits values (p_key, 0, now() + make_interval(secs => p_window_s)) on conflict (key) do nothing;
  select * into r from rate_hits where key = p_key for update;
  if not found then return 1; end if; -- swept this very moment: try again
  if r.resets_at <= now() then r.n := 0; r.resets_at := now() + make_interval(secs => p_window_s); end if;
  if r.n + p_n > p_max then return greatest(1, ceil(extract(epoch from r.resets_at - now())))::int; end if;
  update rate_hits set n = r.n + p_n, resets_at = r.resets_at where key = p_key;
  return 0;
end $$;
revoke execute on function public.rate_hit(text, int, int, int) from public, anon, authenticated;
grant execute on function public.rate_hit(text, int, int, int) to service_role;

-- Books the cost of an AI call before it is made, so that calls sent at the same time see each other.
-- No row back = no budget (video, month or day cap reached), or the account is blocked or deleted.
-- The caller deletes the hold (an ai_usage row) when the real cost is stored; if it crashes, the hold stays and counts as spent.
-- p_free_cap: the month's limit for someone who never had a paid or granted video.
create function public.ai_hold(p_user uuid, p_video uuid, p_hold numeric, p_video_cap numeric, p_user_cap numeric, p_free_cap numeric, p_day_cap numeric)
returns table(hold_id bigint, left_usd numeric) language plpgsql security definer set search_path = public as $$
declare v_month numeric := p_user_cap;
begin
  perform 1 from profiles where id = p_user and blocked_at is null and deleted_at is null for update;
  if not found then return; end if;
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
revoke execute on function public.ai_hold(uuid, uuid, numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated;
grant execute on function public.ai_hold(uuid, uuid, numeric, numeric, numeric, numeric, numeric) to service_role;
