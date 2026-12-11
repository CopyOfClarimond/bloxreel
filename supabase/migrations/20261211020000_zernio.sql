-- Posting goes through Zernio (PLAN.md Decisions): one Zernio profile per user, one Zernio account per connected social.
-- Our own OAuth tokens are gone: the encrypted token columns are dropped.
alter table public.profiles add column zernio_profile_id text unique;

alter table public.social_accounts
  add column zernio_account_id text unique,
  drop column access_enc,
  drop column refresh_enc,
  drop column key_version,
  drop column expires_at,
  drop column scopes;
-- zernio_account_id and zernio_profile_id stay unreadable to users: social_accounts has a column-level grant; profiles is own-row select (the id is useless without the API key).
