-- Pro AI intros (packages/jobs/src/logic/intro.ts). One ai_jobs row per video is also the monthly quota:
-- pending and completed rows count, a failed one gives its intro back by itself.
alter table public.ai_jobs
  alter column video_id drop not null,
  alter column secret_hash drop not null, -- only webhooks need one; the job polls
  drop constraint ai_jobs_video_id_fkey,
  -- a removed game must not hand back intros that were already made
  add constraint ai_jobs_video_id_fkey foreign key (video_id) references public.videos(id) on delete set null,
  add column started_at timestamptz,
  add column error text;
drop index public.ai_jobs_video_id_idx;
create unique index ai_jobs_one_per_video on public.ai_jobs(video_id);

-- The job id if this checked video gets an intro, else null. The profile lock makes it safe when several videos finish at once.
-- p_every 3 = an intro only when the user's 2 videos before this one had none.
create function public.claim_ai_intro(p_video uuid, p_quota int, p_every int)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v videos;
  v_from timestamptz;
  v_id uuid;
begin
  select * into v from videos where id = p_video;
  if not found or v.is_trial or v.status <> 'ready' or v.recipe is null then return null; end if;
  perform 1 from profiles where id = v.user_id and blocked_at is null and deleted_at is null for update;
  if not found then return null; end if;
  if exists (select 1 from games where id = v.game_id and profile #>> '{contentSettings,allowAi}' = 'false') then return null; end if;

  -- Start of the current plan month; a yearly plan has twelve of them per payment.
  select coalesce((
      select max(s.current_period_start + make_interval(months => k)) from generate_series(0, 11) k
      where (k = 0 or s.billing_interval = 'year') and s.current_period_start + make_interval(months => k) <= now()
    ), date_trunc('month', now())) into v_from
  from subscriptions s
  where s.user_id = v.user_id and s.plan = 'pro' and s.status in ('active','past_due')
  order by s.updated_at desc limit 1;
  if not found then return null; end if;

  -- A pending row older than an hour belongs to a run that died.
  if (select count(*) from ai_jobs where user_id = v.user_id and created_at >= v_from
        and (status = 'completed' or (status = 'pending' and created_at > now() - interval '1 hour'))) >= p_quota then return null; end if;
  if exists (
    select 1 from (
      select id from videos
      where user_id = v.user_id and id <> v.id and not is_trial and status in ('ready','awaiting_approval','approved','posted','rejected')
      order by created_at desc limit greatest(p_every - 1, 0)
    ) last join ai_jobs j on j.video_id = last.id
    where j.status = 'completed' or (j.status = 'pending' and j.created_at > now() - interval '1 hour')
  ) then return null; end if;

  insert into ai_jobs(user_id, video_id, provider) values (v.user_id, v.id, 'higgsfield')
  on conflict (video_id) do nothing returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.claim_ai_intro(uuid, int, int) from public, anon, authenticated;
grant execute on function public.claim_ai_intro(uuid, int, int) to service_role;

-- Puts the joined file in place and counts the intro, in one transaction. Returns the replaced file's key,
-- or null when the video already moved on without an intro (then the intro is given back).
create function public.finish_ai_intro(p_job uuid, p_master text, p_intro text, p_bytes bigint, p_duration real)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_video uuid;
  v_old text;
begin
  select video_id into v_video from ai_jobs where id = p_job and status = 'pending' for update;
  if not found then return null; end if;
  select master_key into v_old from videos where id = v_video and status = 'ready' for update;
  if v_old is null then
    update ai_jobs set status = 'failed', error = 'the video moved on before the intro was done' where id = p_job;
    return null;
  end if;
  update videos set master_key = p_master, bytes = p_bytes, duration_s = p_duration, has_ai = true, updated_at = now() where id = v_video;
  update ai_jobs set status = 'completed', result_key = p_intro where id = p_job;
  return v_old;
end $$;
revoke execute on function public.finish_ai_intro(uuid, text, text, bigint, real) from public, anon, authenticated;
grant execute on function public.finish_ai_intro(uuid, text, text, bigint, real) to service_role;
