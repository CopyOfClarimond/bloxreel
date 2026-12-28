-- Fixes of the launch bug sweep, 2026-12-28.

-- As in 20261219000000, plus new_version: a video whose new version is being made (or waits) is not approved.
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
    if exists (select 1 from videos c where c.parent_id = v.id and c.status not in ('failed','refunded','rejected')) then raise exception 'new_version'; end if;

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

-- As in 20261219000000, plus new_version, also for "post now".
create or replace function public.set_slots(p_user uuid, p_items jsonb, p_retry boolean)
returns void language plpgsql security definer set search_path = public as $$
declare it record;
begin
  for it in select * from jsonb_to_recordset(p_items) as x("videoId" uuid, "slotAt" timestamptz) order by "videoId" loop
    if it."slotAt" is null or it."slotAt" > now() + interval '367 days' then raise exception 'bad_slot'; end if;
    perform 1 from posts where video_id = it."videoId" and user_id = p_user for update;
    if exists (select 1 from videos c where c.parent_id = it."videoId" and c.status not in ('failed','refunded','rejected'))
      and exists (select 1 from videos where id = it."videoId" and user_id = p_user) then raise exception 'new_version'; end if;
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

-- After a game got another account set: its posts that have not gone out move to that set's account of the same platform. A platform
-- with no account there goes back to draft, and a video with nothing left to post goes back to the approve list. Returns the drafts made.
create function public.move_game_posts(p_user uuid, p_game uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_set int;
  v_videos uuid[];
  v_n int;
begin
  select social_set into v_set from game_post_settings where game_id = p_game and user_id = p_user for update;
  if not found then return 0; end if;
  perform 1 from posts p join videos v on v.id = p.video_id where v.game_id = p_game and p.user_id = p_user for update of p;

  update posts p set social_account_id = a.id, updated_at = now()
  from videos v, social_accounts a
  where v.id = p.video_id and v.game_id = p_game and p.user_id = p_user and p.status = 'scheduled'
    and a.user_id = p_user and a.status = 'active' and a.platform = p.platform and a.set_no = v_set
    and p.social_account_id is distinct from a.id;

  -- A post waiting for a login loses the old set's account, so reconnecting picks one of the new set.
  update posts p set social_account_id = null, updated_at = now()
  from videos v, social_accounts a
  where v.id = p.video_id and v.game_id = p_game and p.user_id = p_user and p.status = 'needs_reconnect'
    and a.id = p.social_account_id and a.set_no <> v_set;

  -- Back again: a draft that kept its time was taken off by an earlier switch.
  update posts p set status = 'scheduled', slot_at = greatest(p.slot_at, now()), social_account_id = a.id,
    attempts = 0, last_error = null, updated_at = now()
  from videos v, social_accounts a
  where v.id = p.video_id and v.game_id = p_game and v.status = 'approved' and p.user_id = p_user
    and p.status = 'draft' and p.slot_at is not null
    and a.user_id = p_user and a.status = 'active' and a.platform = p.platform and a.set_no = v_set
    and exists (select 1 from game_post_settings s where s.game_id = p_game and p.platform = any(coalesce(s.platforms, '{youtube,tiktok,instagram}')));

  with d as (
    update posts p set status = 'draft', social_account_id = null, updated_at = now()
    from videos v
    where v.id = p.video_id and v.game_id = p_game and p.user_id = p_user and p.status = 'scheduled'
      and not exists (select 1 from social_accounts a where a.user_id = p_user and a.status = 'active' and a.platform = p.platform and a.set_no = v_set)
    returning p.video_id
  ) select coalesce(array_agg(video_id), '{}') into v_videos from d;
  v_n := cardinality(v_videos);

  with back as (
    update videos set status = 'awaiting_approval', updated_at = now()
    where id = any(v_videos) and status = 'approved'
      and not exists (select 1 from posts where video_id = videos.id and status in ('scheduled','publishing','published','needs_reconnect'))
    returning id
  ) update posts set slot_at = null where status = 'draft' and video_id in (select id from back); -- approving picks a new time
  return v_n;
end $$;
revoke execute on function public.move_game_posts(uuid, uuid) from public, anon, authenticated;
grant execute on function public.move_game_posts(uuid, uuid) to service_role;

-- YouTube numbers not refreshed for 30 days are removed (YouTube API policy III.E.4). Lessons keep their text, without the post ids.
create function public.forget_old_youtube_stats(p_before timestamptz)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_ids text[];
  v_n int;
begin
  with d as (
    delete from post_stats t using posts p
    where p.id = t.post_id and p.platform = 'youtube' and t.fetched_at < p_before
    returning t.post_id
  ) select coalesce(array_agg(distinct post_id::text), '{}'), count(*) into v_ids, v_n from d;
  if v_n = 0 then return 0; end if;
  -- only the posts with no numbers left
  v_ids := array(select i from unnest(v_ids) i where not exists (select 1 from post_stats where post_id = i::uuid));

  update posts set drops = null where id = any(v_ids::uuid[]) and drops is not null;
  -- A number the app worked out from those stats goes with its last post id.
  delete from lessons l
  where l.source = 'stats' and exists (select 1 from jsonb_path_query(l.evidence, '$[*]') e where e->'postIds' ?| v_ids)
    and not exists (select 1 from jsonb_path_query(l.evidence, '$[*]') e, jsonb_array_elements_text(e->'postIds') i where not i = any(v_ids));
  update lessons l set evidence = (
    select coalesce(jsonb_agg(case when e->'postIds' ?| v_ids then jsonb_build_object('videoId', e->'videoId', 'postIds', (e->'postIds') - v_ids) else e end), '[]')
    from jsonb_path_query(l.evidence, '$[*]') e)
  where exists (select 1 from jsonb_path_query(l.evidence, '$[*]') e where e->'postIds' ?| v_ids);
  return v_n;
end $$;
revoke execute on function public.forget_old_youtube_stats(timestamptz) from public, anon, authenticated;
grant execute on function public.forget_old_youtube_stats(timestamptz) to service_role;
