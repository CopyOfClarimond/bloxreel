-- The owner's "Use more" (1) / "Use less" (-1) on a lesson. save_study updates lessons in place, so it survives a new study.
alter table public.lessons add column weight smallint not null default 0 check (weight in (-1, 0, 1));
