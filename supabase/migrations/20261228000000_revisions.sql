-- "Make it again, but...": new versions cut from the same clips, what the user asked for, and the weekly video ideas.

-- ---------- versions ----------
alter table public.videos add column parent_id uuid references public.videos(id) on delete set null;
-- A video has one live next version; a failed or refunded one frees the place.
create unique index videos_one_next on public.videos(parent_id) where parent_id is not null and status not in ('failed','refunded');

-- ---------- remembered taste ----------
create table public.taste_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  video_id uuid references public.videos(id) on delete set null,
  text text not null check (char_length(text) <= 300),
  prefs jsonb not null default '{}',
  created_at timestamptz not null default now(),
  retired_at timestamptz
);
create index on public.taste_notes(user_id, created_at);
create index on public.taste_notes(video_id);
alter table public.taste_notes enable row level security;
revoke all on public.taste_notes from anon, authenticated;
grant select on public.taste_notes to authenticated;
grant all on public.taste_notes to service_role;
create policy own_rows on public.taste_notes for select to authenticated using (user_id = (select auth.uid()));

-- ---------- ideas ----------
create table public.ideas (
  id uuid primary key default gen_random_uuid(),
  week date not null,
  format text not null check (char_length(format) <= 40),
  title text not null check (char_length(title) <= 80),
  angle text not null check (char_length(angle) <= 240),
  skeleton jsonb not null,
  source_url text not null check (char_length(source_url) <= 500),
  created_at timestamptz not null default now()
);
create index on public.ideas(created_at);
alter table public.ideas enable row level security;
revoke all on public.ideas from anon, authenticated;
grant all on public.ideas to service_role;

-- ---------- a new version ----------
-- One transaction under the profile lock, so two clicks make one version. p_revisions = versions per video and plan, e.g. {"cheap":1,"pro":3}.
-- moment_map = {moment id of any earlier version: moment id of the new one}, so stills saved by the old ids can be found again.
-- Raises: not_found | not_ready | clips_gone | already_revised | no_revisions | no_credits | blocked.
create function public.start_revision(p_user uuid, p_parent uuid, p_text text, p_prefs jsonb, p_revisions jsonb)
returns table(video_id uuid, moment_map jsonb) language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v videos;
  v_child uuid := gen_random_uuid();
  v_grant bigint;
  v_max int;
  v_chain int;
  v_map jsonb;
begin
  perform 1 from profiles where id = p_user and blocked_at is null and deleted_at is null for update;
  if not found then raise exception 'blocked'; end if;
  select * into v from videos where id = p_parent and user_id = p_user for update;
  if not found then raise exception 'not_found'; end if;
  if exists (select 1 from videos where parent_id = v.id and status not in ('failed','refunded')) then raise exception 'already_revised'; end if;
  if v.recipe is null or not (v.status = 'ready' or (v.status = 'awaiting_approval' and not v.is_trial)) then raise exception 'not_ready'; end if;
  if not exists (select 1 from moments where video_id = v.id) then raise exception 'clips_gone'; end if;

  if v.is_trial then
    -- A failed version gives its credit back, so tries have an end (the same numbers as reserveVideo in the web app).
    if (select count(*) from videos where user_id = p_user and is_trial and recipe is not null) >= 7
       or (select count(*) from credit_ledger where user_id = p_user and bucket = 'trial' and delta = -1) >= 25 then
      raise exception 'no_credits';
    end if;
    select g.id into v_grant from credit_ledger g
    where g.user_id = p_user and g.grant_id is null and g.bucket = 'trial' and (g.expires_at is null or g.expires_at > now())
      and g.delta + coalesce((select sum(c.delta) from credit_ledger c where c.grant_id = g.id), 0) > 0
    order by g.id limit 1;
    if v_grant is null then raise exception 'no_credits'; end if;
  else
    select (p_revisions->>n.plan)::int into v_max from plan_now(p_user) n;
    with recursive up as (
      select id, parent_id, status from videos where id = v.id
      union all select w.id, w.parent_id, w.status from videos w join up on w.id = up.parent_id
    ) select count(*) into v_chain from up where status not in ('failed','refunded');
    if v_max is null or v_chain > v_max then raise exception 'no_revisions'; end if;
  end if;

  insert into videos(id, user_id, game_id, type, status, is_trial, parent_id)
  values (v_child, p_user, v.game_id, v.type, 'validating', v.is_trial, v.id);
  if v.is_trial then
    insert into credit_ledger(user_id, delta, bucket, reason, ref, grant_id)
    values (p_user, -1, 'trial', 'video', 'video:' || v_child, v_grant);
  end if;

  with src as (select m.*, gen_random_uuid() as new_id from moments m where m.video_id = v.id),
  copied as (
    insert into moments(id, video_id, user_id, clip_key, start_s, end_s, signals, heuristic_score, ai_score, used, note)
    select new_id, v_child, user_id, clip_key, start_s, end_s, signals, heuristic_score, ai_score, used, note from src
  )
  select jsonb_object_agg(a.id, src.new_id) into v_map from src join moments a on a.user_id = p_user and a.clip_key = src.clip_key;

  insert into taste_notes(user_id, video_id, text, prefs) values (p_user, v_child, left(p_text, 300), coalesce(p_prefs, '{}'));
  -- Only the newest 20 are used, so older ones are not kept.
  delete from taste_notes where id in (
    select id from taste_notes where user_id = p_user order by created_at desc, id offset 20);

  return query select v_child, v_map;
end $$;
revoke execute on function public.start_revision(uuid, uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.start_revision(uuid, uuid, text, jsonb, jsonb) to service_role;

-- A paid new version is ready: it takes the place of the one it replaces, if that one is still waiting, or approved with no post out yet.
create function public.finish_revision(p_child uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_parent uuid;
  v_status text;
begin
  select parent_id into v_parent from videos where id = p_child and not is_trial and status in ('ready','awaiting_approval');
  if v_parent is null then return false; end if;
  select status into v_status from videos where id = v_parent for update;
  if v_status not in ('ready','awaiting_approval','approved') then return false; end if;
  perform 1 from posts where video_id = v_parent for update; -- waits for a publish job that is claiming a post right now
  if exists (select 1 from posts where video_id = v_parent and status in ('publishing','published')) then return false; end if;
  update videos set status = 'rejected', updated_at = now() where id = v_parent;
  update posts set status = 'cancelled', updated_at = now() where video_id = v_parent and status in ('draft','scheduled','needs_reconnect','failed');
  return true;
end $$;
revoke execute on function public.finish_revision(uuid) from public, anon, authenticated;
grant execute on function public.finish_revision(uuid) to service_role;

-- Unlocking the free versions: only the newest live one of a chain goes on to approval. True = this is it (and the ones before it
-- are put away). False = a newer one is finished (this one is put away) or still being made (this one waits for it).
create function public.settle_versions(p_video uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_child text;
begin
  perform 1 from videos where id = p_video for update;
  select status into v_child from videos where parent_id = p_video and status not in ('failed','refunded');
  if v_child in ('reserved','recording','uploading','validating') then return false; end if;
  if v_child is not null then
    update videos set status = 'rejected', updated_at = now() where id = p_video and status in ('ready','awaiting_approval');
    return false;
  end if;
  with recursive up as (
    select parent_id from videos where id = p_video
    union all select w.parent_id from videos w join up on w.id = up.parent_id
  )
  update videos set status = 'rejected', updated_at = now() where id in (select parent_id from up) and status in ('ready','awaiting_approval');
  return true;
end $$;
revoke execute on function public.settle_versions(uuid) from public, anon, authenticated;
grant execute on function public.settle_versions(uuid) to service_role;

-- As in 20261218000000, plus: a paid new version cost no credit, so it does not count toward the refund limit, and the wish of
-- a version that failed is forgotten (the user may send the same text again).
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
     and (v.parent_id is null or exists (select 1 from credit_ledger where ref = 'video:' || p_video))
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
  if v.parent_id is not null then delete from taste_notes where video_id = p_video; end if;
  return case when v_capped then 'capped' else 'ok' end;
end $$;

-- As in 20261211000000, plus, for the free videos: while one can still be changed, the next free one is a new version of it
-- (revise_first), and while one is being made nobody starts another (still_making). Under the profile lock, so two PCs cannot both start one.
create or replace function public.reserve_video(p_user uuid, p_video uuid, p_allow_trial boolean)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_blocked timestamptz;
  v_bucket text;
  v_grant bigint;
  v_last videos;
begin
  select blocked_at into v_blocked from profiles where id = p_user for update;
  if not found then raise exception 'no_profile'; end if;
  if v_blocked is not null then raise exception 'blocked'; end if;

  -- a refunded video id must never be reused for a free reservation
  if exists (select 1 from credit_ledger where ref = 'refund:' || p_video) then raise exception 'already_refunded'; end if;
  select bucket into v_bucket from credit_ledger where ref = 'video:' || p_video;
  if found then return v_bucket; end if;

  -- Only when this one would be a free video: nothing else is left to spend.
  if not exists (
    select 1 from credit_ledger g where g.user_id = p_user and g.grant_id is null and g.bucket <> 'trial'
      and (g.expires_at is null or g.expires_at > now())
      and g.delta + coalesce((select sum(c.delta) from credit_ledger c where c.grant_id = g.id), 0) > 0
  ) then
    select w.* into v_last from credit_ledger s join videos w on s.ref = 'video:' || w.id
    where s.user_id = p_user and s.bucket = 'trial' and s.delta = -1 and w.id <> p_video and w.status not in ('failed','refunded','rejected')
    order by w.created_at desc, s.id desc limit 1;
    -- An upload nothing has touched for 20 minutes is dead too: the PC is filming again.
    if v_last.status = 'uploading' and v_last.updated_at < now() - interval '20 minutes' then
      perform close_video(v_last.id, array['uploading'], 'failed', 'stopped: upload went quiet', null);
    elsif v_last.status in ('uploading','validating') then
      raise exception 'still_making';
    end if;
    -- The app films one at a time, so one still 'filming' is dead: given back here, before the balance is read.
    if v_last.status in ('reserved','recording') then
      perform close_video(v_last.id, array['reserved','recording'], 'failed', 'stopped: filming started again', null);
    elsif v_last.status = 'ready' and exists (select 1 from moments m where m.video_id = v_last.id)
      and exists (select 1 from credit_ledger g where g.user_id = p_user and g.grant_id is null and g.bucket = 'trial'
        and (g.expires_at is null or g.expires_at > now())
        and g.delta + coalesce((select sum(c.delta) from credit_ledger c where c.grant_id = g.id), 0) > 0) then
      raise exception 'revise_first';
    end if;
  end if;

  select g.id, g.bucket into v_grant, v_bucket
  from credit_ledger g
  where g.user_id = p_user and g.grant_id is null
    and (g.expires_at is null or g.expires_at > now())
    and (p_allow_trial or g.bucket <> 'trial')
    and g.delta + coalesce((select sum(c.delta) from credit_ledger c where c.grant_id = g.id), 0) > 0
  order by case g.bucket when 'plan' then 0 when 'referral' then 1 when 'pack' then 2 else 3 end,
           g.expires_at asc nulls last, g.id
  limit 1;
  if v_grant is null then raise exception 'no_credits'; end if;

  insert into credit_ledger(user_id, delta, bucket, reason, ref, grant_id)
  values (p_user, -1, v_bucket, 'video', 'video:' || p_video, v_grant);
  return v_bucket;
end $$;

-- ---------- cleanup ----------
-- Versions share their clips. A clip file goes only when no version that uses it is new enough to keep it.
create function public.old_raw_clips(p_before timestamptz)
returns table(id uuid, clip_key text, video_id uuid, user_id uuid)
language sql stable security definer set search_path = public as $$
  select m.id, m.clip_key, m.video_id, m.user_id
  from moments m join videos v on v.id = m.video_id
  where v.created_at < p_before
    and not exists (
      select 1 from moments k join videos w on w.id = k.video_id
      where k.clip_key = m.clip_key and w.created_at >= p_before and w.status not in ('failed','refunded','rejected'))
$$;
create index moments_clip_key on public.moments(clip_key);
revoke execute on function public.old_raw_clips(timestamptz) from public, anon, authenticated;
grant execute on function public.old_raw_clips(timestamptz) to service_role;
