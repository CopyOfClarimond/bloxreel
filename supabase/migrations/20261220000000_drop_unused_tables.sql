-- Made for features that were never built; no code reads or writes them.
alter table public.videos drop column if exists batch_id;
drop table if exists public.batches, public.referrals, public.notifications, public.hooks;
