-- Learning loop: what a study run stores, and the functions the study-games job calls.

alter table public.games add column studied_at timestamptz;

alter table public.lessons
  add column about text check (about in ('hook','opening','pacing','text','story','length','music','time')),
  add column source text not null default 'ai' check (source in ('ai','stats')), -- stats = computed without AI, at most one per topic
  add column updated_at timestamptz not null default now();

-- [{fromS, toS, lostPct, usualPct, onScreen, cause}]: where viewers left this post. Written by the study run.
alter table public.posts add column drops jsonb;

-- Raw clips and their moments are deleted after 7 days, often before the stats are in, so keep what the first shot showed.
alter table public.videos add column opening_signals jsonb;

create function public.keep_opening_signals() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.opening_signals := (select m.signals from moments m
    where m.video_id = new.id and m.id::text = new.recipe #>> '{shots,0,clipId}');
  return new;
end $$;
revoke execute on function public.keep_opening_signals() from public, anon, authenticated;

create trigger keep_opening_signals before update of recipe on public.videos
for each row when (new.recipe is distinct from old.recipe) execute function public.keep_opening_signals();

-- Due: 3 videos reached their 72 h stats since the last study (or ever), or a week passed and the last study ran
-- before the newest posts had their final numbers (day 10).
create function public.games_to_study(p_now timestamptz, p_limit int)
returns table(game_id uuid, user_id uuid, name text, timezone text, studied_at timestamptz)
language sql stable security definer set search_path = public as $$
  select g.id, g.user_id, g.name, coalesce(s.timezone, 'UTC'), g.studied_at
  from games g
  join profiles p on p.id = g.user_id and p.deleted_at is null and p.blocked_at is null
  left join game_post_settings s on s.game_id = g.id
  cross join lateral (
    select count(distinct v.id) filter (where g.studied_at is null or o.slot_at > g.studied_at - interval '3 days') as fresh,
           max(o.slot_at) as newest
    from videos v join posts o on o.video_id = v.id
    where v.game_id = g.id and o.status = 'published' and o.slot_at <= p_now - interval '3 days'
      and exists (select 1 from post_stats t where t.post_id = o.id and t.checkpoint in ('72h','7d'))
  ) r
  where r.fresh >= 3
     or (g.studied_at <= p_now - interval '7 days' and r.newest > g.studied_at - interval '10 days')
  order by g.studied_at nulls first, g.id
  limit p_limit
$$;
revoke execute on function public.games_to_study(timestamptz, int) from public, anon, authenticated;
grant execute on function public.games_to_study(timestamptz, int) to service_role;

-- One transaction. False = another run saved a study of this game first and nothing was changed.
create function public.save_study(p_game uuid, p_prev timestamptz, p_now timestamptz, p_lessons jsonb, p_retire uuid[], p_drops jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  update games set studied_at = p_now where id = p_game and studied_at is not distinct from p_prev returning user_id into v_user;
  if v_user is null then return false; end if;

  update lessons set retired_at = p_now, updated_at = p_now where game_id = p_game and id = any(p_retire) and retired_at is null;
  update lessons l set text = x.text, evidence = x.evidence, confidence = x.confidence, about = x.about, source = x.source, updated_at = p_now
  from jsonb_to_recordset(p_lessons) as x(id uuid, text text, evidence jsonb, confidence real, about text, source text)
  where l.id = x.id and l.game_id = p_game and l.retired_at is null;
  insert into lessons(game_id, user_id, text, evidence, confidence, about, source)
  select p_game, v_user, x.text, x.evidence, x.confidence, x.about, x.source
  from jsonb_to_recordset(p_lessons) as x(id uuid, text text, evidence jsonb, confidence real, about text, source text)
  where x.id is null;

  update posts o set drops = x.drops
  from jsonb_to_recordset(p_drops) as x(id uuid, drops jsonb), videos v
  where o.id = x.id and v.id = o.video_id and v.game_id = p_game;
  return true;
end $$;
revoke execute on function public.save_study(uuid, timestamptz, timestamptz, jsonb, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.save_study(uuid, timestamptz, timestamptz, jsonb, uuid[], jsonb) to service_role;

-- What studying cost each user; above its cap the job stops calling the AI.
create function public.study_spend_since(p_users uuid[], p_since timestamptz)
returns table(user_id uuid, usd numeric) language sql stable security definer set search_path = public as $$
  select a.user_id, sum(a.cost_usd) from ai_usage a
  where a.user_id = any(p_users) and a.created_at >= p_since and a.model = 'studyLessons' group by a.user_id
$$;
revoke execute on function public.study_spend_since(uuid[], timestamptz) from public, anon, authenticated;
grant execute on function public.study_spend_since(uuid[], timestamptz) to service_role;
