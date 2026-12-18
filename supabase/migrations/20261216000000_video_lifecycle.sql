-- Video lifecycle after upload: approve, schedule, refund cap, yearly plan credits, storage cleanup.
-- post_stats(post_id) needs no index of its own: unique (post_id, checkpoint) already covers it.
create index posts_status_slot on public.posts(status, slot_at);
create index videos_status_updated on public.videos(status, updated_at);
create index ai_usage_created on public.ai_usage(created_at);
create index audit_log_user_action on public.audit_log(user_id, action, at);

-- What the desktop saw in a clip, in one sentence (signals and heuristic_score already exist).
alter table public.moments add column note text check (char_length(note) <= 300);

-- Ends a video and gives the credit back, in one transaction. Returns ok | capped | bad_status | not_found.
-- p_cap: a returned recipe is enough to render the video at home, so refunds after it are limited per 24 h. null = our fault, no limit.
create function public.close_video(p_video uuid, p_from text[], p_to text, p_error text, p_cap int)
returns text language plpgsql security definer set search_path = public as $$
declare
  v videos;
  v_capped boolean := false;
begin
  select * into v from videos where id = p_video for update;
  if not found then return 'not_found'; end if;
  if not (v.status = any(p_from)) then return 'bad_status'; end if;

  if p_cap is not null and v.recipe is not null and not v.is_trial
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
revoke execute on function public.close_video(uuid, text[], text, text, int) from public, anon, authenticated;
grant execute on function public.close_video(uuid, text[], text, text, int) to service_role;

-- Approves every item or none. p_items: [{"videoId": uuid, "slotAt": timestamptz}]. p_tiktok null = the game's saved options.
-- Raises: not_waiting | slot_taken | tiktok_privacy | no_accounts. An already approved video is skipped (double click, lost response).
create function public.approve_videos(p_user uuid, p_items jsonb, p_tiktok jsonb)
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
    v_text := concat_ws(' ', nullif(v.recipe->>'hookText', ''), v_game.name);
    v_total := 0;
    for acc in
      select distinct on (platform) platform, id from social_accounts
      where user_id = p_user and status = 'active' and platform = any(coalesce(v_set.platforms, '{youtube,tiktok,instagram}'))
      order by platform, created_at desc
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
revoke execute on function public.approve_videos(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.approve_videos(uuid, jsonb, jsonb) to service_role;

-- Back to the approve list. Raises: posting_now | not_scheduled.
create function public.unschedule_video(p_user uuid, p_video uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  select status into v_status from videos where id = p_video and user_id = p_user for update;
  if v_status = 'awaiting_approval' then return; end if;
  perform 1 from posts where video_id = p_video for update; -- waits for a publish job that is claiming a post right now
  if exists (select 1 from posts where video_id = p_video and status = 'publishing') then raise exception 'posting_now'; end if;
  update posts set status = 'draft', slot_at = null, updated_at = now()
  where video_id = p_video and user_id = p_user and status in ('scheduled','needs_reconnect','failed');
  if not found then raise exception 'not_scheduled'; end if;
  update videos set status = 'awaiting_approval', updated_at = now()
  where id = p_video and user_id = p_user and status = 'approved'
    and not exists (select 1 from posts where video_id = p_video and status = 'published');
end $$;
revoke execute on function public.unschedule_video(uuid, uuid) from public, anon, authenticated;
grant execute on function public.unschedule_video(uuid, uuid) to service_role;

-- Moves every item or none. p_retry ("post now") also revives failed and needs_reconnect posts on a connected account.
-- Raises: posting_now | not_scheduled | no_accounts | bad_slot.
create function public.set_slots(p_user uuid, p_items jsonb, p_retry boolean)
returns void language plpgsql security definer set search_path = public as $$
declare it record;
begin
  for it in select * from jsonb_to_recordset(p_items) as x("videoId" uuid, "slotAt" timestamptz) order by "videoId" loop
    if it."slotAt" is null or it."slotAt" > now() + interval '367 days' then raise exception 'bad_slot'; end if;
    perform 1 from posts where video_id = it."videoId" and user_id = p_user for update;
    if p_retry then
      update posts p set status = 'scheduled', slot_at = greatest(it."slotAt", now()), social_account_id = a.id,
        attempts = 0, last_error = null, updated_at = now()
      from (select distinct on (platform) platform, id from social_accounts
            where user_id = p_user and status = 'active' order by platform, created_at desc) a
      where p.video_id = it."videoId" and p.user_id = p_user and a.platform = p.platform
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
revoke execute on function public.set_slots(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.set_slots(uuid, jsonb, boolean) to service_role;

-- Files of deleted video rows: the keys are gone with the row, so the folders are queued here and emptied by the lifecycle job.
create table public.storage_trash (
  id bigint generated always as identity primary key,
  prefix text not null,
  created_at timestamptz not null default now()
);
alter table public.storage_trash enable row level security;
revoke all on public.storage_trash from anon, authenticated;
grant all on public.storage_trash to service_role;
grant usage, select on sequence public.storage_trash_id_seq to service_role;

create function public.trash_video_files() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into storage_trash(prefix) values
    ('u/' || old.user_id || '/' || old.id || '/'),   -- uploads (clips, final)
    ('u/' || old.user_id || '/v/' || old.id || '/'); -- server renders (preview, master)
  return null;
end $$;
revoke execute on function public.trash_video_files() from public, anon, authenticated;
create trigger videos_trash_files after delete on public.videos
  for each row when (old.status <> 'reserved') execute function public.trash_video_files();

-- Deletes a game with its videos and posts. Unfinished videos get their credit back. Raises: posting_now.
create function public.remove_game(p_user uuid, p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform 1 from games where id = p_game and user_id = p_user for update;
  if not found then return; end if;
  perform 1 from posts p join videos v on v.id = p.video_id where v.game_id = p_game for update of p;
  if exists (select 1 from posts p join videos v on v.id = p.video_id where v.game_id = p_game and p.status = 'publishing') then
    raise exception 'posting_now';
  end if;
  -- after the recipe is out the refund cap applies, so those credits are not returned here
  perform refund_video(id) from videos where game_id = p_game and recipe is null and status in ('reserved','recording','uploading');
  delete from games where id = p_game;
end $$;
revoke execute on function public.remove_game(uuid, uuid) from public, anon, authenticated;
grant execute on function public.remove_game(uuid, uuid) to service_role;

-- A yearly plan is paid once but gets its videos every month. The payment webhook grants month 1; this grants the rest
-- (and month 1 if the webhook could not). Idempotent: one ref per subscription month.
create function public.grant_yearly_credits(p_cheap int, p_pro int)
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
    and (w.k > 0 or w.start_at < now() - interval '1 hour')
    and not exists (
      select 1 from credit_ledger g
      where g.user_id = s.user_id and g.bucket = 'plan' and g.grant_id is null and g.created_at >= w.start_at - interval '1 hour'
    )
  on conflict (ref) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.grant_yearly_credits(int, int) from public, anon, authenticated;
grant execute on function public.grant_yearly_credits(int, int) to service_role;

-- Summed in the database: a plain select stops at 1000 rows and would under-count the spend.
create function public.ai_spend_since(p_since timestamptz)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(cost_usd), 0) from ai_usage where created_at >= p_since
$$;
revoke execute on function public.ai_spend_since(timestamptz) from public, anon, authenticated;
grant execute on function public.ai_spend_since(timestamptz) to service_role;
