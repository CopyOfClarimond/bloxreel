-- Learning from stats is a plan feature (packages/shared/src/plans.ts, learns). The plan names come in as an argument.
-- games_to_study() with the plan filter before the limit, so games that never get studied cannot fill the queue.
create function public.games_to_learn(p_now timestamptz, p_limit int, p_plans text[])
returns table(game_id uuid, user_id uuid, name text, timezone text, studied_at timestamptz)
language sql stable security definer set search_path = public as $$
  select g.* from games_to_study(p_now, 2147483647) g
  where exists (select 1 from plan_now(g.user_id) p where p.plan = any(p_plans))
  order by g.studied_at nulls first, g.game_id
  limit p_limit
$$;
revoke execute on function public.games_to_learn(timestamptz, int, text[]) from public, anon, authenticated;
grant execute on function public.games_to_learn(timestamptz, int, text[]) to service_role;
