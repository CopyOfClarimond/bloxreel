# BloxReel setup

Never paste keys into chat or commit them to git. Keys go in three places only:
1. `apps/web/.env.local` (your PC, for local testing)
2. Vercel > Project > Settings > Environment Variables (the website)
3. Trigger.dev > Project > Environment Variables (the background jobs)

Variable names below match `apps/web/.env.example` exactly. Copy that file to `apps/web/.env.local` to start.

---

## A) Free prototype setup (no card, no approvals)

Tip: make one shared Gmail for the business and sign up to every service below with it, so you both can log in.

### 1. Supabase (database, login, file storage)
1. supabase.com > Start your project > sign in with the shared Gmail > New project. Pick a region near you, set a database password (save it in a password manager).
2. Settings > API Keys. Copy:
   - Project URL -> `NEXT_PUBLIC_SUPABASE_URL`
   - anon / public key -> `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - service_role key -> `SUPABASE_SERVICE_ROLE_KEY` (secret, server only)
3. Database: run every file in `supabase/migrations/` in filename order, and again for new files **before** deploying code that came with them.
   - Easy way: SQL Editor > New query > paste a file > Run. Repeat for each file in filename order.
   - Or CLI: `npx supabase login`, `npx supabase link --project-ref <ref>`, `npx supabase db push`.
4. Storage > New bucket > name `videos` > keep **Public OFF** (private).
5. Storage > Settings (S3 Connection) > turn on the S3 protocol. Copy the endpoint and region shown there. Click New access key, copy both values.
   - Endpoint -> `STORAGE_S3_ENDPOINT` (looks like `https://<ref>.storage.supabase.co/storage/v1/s3`)
   - Region -> `STORAGE_S3_REGION` (e.g. `us-east-1`)
   - Access key id -> `R2_ACCESS_KEY_ID`, secret -> `R2_SECRET_ACCESS_KEY` (the names say R2 but they hold the Supabase keys)
   - `R2_BUCKET=videos`. Leave `R2_ACCOUNT_ID` empty.
6. Auth > URL Configuration: Site URL = your Vercel URL (step 2), add `https://<vercel-url>/auth/callback` to Redirect URLs.
7. Known risk: presigned multipart uploads to Supabase S3 are untested. Uploads come from the desktop app (not a browser), so CORS does not apply. Test one real upload; if it fails at the finish step, switch to Cloudflare R2 (part B).

### 2. Vercel (the website)
1. vercel.com > sign up with GitHub > Add New > Project > import the repo.
2. Root Directory: `apps/web`. Framework: Next.js.
3. `DESKTOP_DOWNLOAD_URL` is optional (installer link). While the GitHub repo is private, the default link (GitHub release `desktop-latest`) only works for people logged in to GitHub with repo access; at launch point it at a public file (R2).
4. Add env vars (below, all sections) then Deploy. You get a public URL like `https://bloxreel-xyz.vercel.app`.
4. Set `NEXT_PUBLIC_SITE_URL` to that URL and redeploy.

### 3. Trigger.dev (background jobs, free tier)
1. trigger.dev > sign up > create a project. Copy the project ref (`proj_...`) -> `TRIGGER_PROJECT_REF`.
2. Project > API Keys: secret key -> `TRIGGER_SECRET_KEY` (needed by the website too).
3. Deploy the jobs from `packages/jobs`: `npx trigger.dev@latest login`, then `npx trigger.dev@latest deploy` (run in `packages/jobs`). Before deploy, set the project ref in the same shell: `$env:TRIGGER_PROJECT_REF="proj_..."` (PowerShell), because `packages/jobs` does not read `apps/web/.env.local`.
4. Trigger.dev > Environment Variables (production). `node scripts/sync-trigger.mjs` sends them from `apps/web/.env.local` (`--dry` only lists the names). By hand, add the jobs ones:
   `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SITE_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `STORAGE_S3_ENDPOINT`, `STORAGE_S3_REGION`, `RESEND_API_KEY`, `EMAIL_FROM`, `OPS_EMAILS`, `ZERNIO_API_KEY`, `PADDLE_API_KEY`, `PADDLE_ENV` (the daily job cancels subscriptions of deleted accounts with them; without both it cannot, and mails `OPS_EMAILS`).
   Optional: `EDITOR_ASSETS_DIR`, `KILL_SWITCH`, `AI_DAILY_ALERT_USD`, `ANTHROPIC_API_KEY` (needed here for the learning loop), `HIGGSFIELD_KEY`, `HIGGSFIELD_SECRET`, `COMPANY_NAME`, `COMPANY_ADDRESS` (set these two and `SUPPORT_EMAIL` in Vercel before launch: the legal pages use them, and win-back emails are not sent without them. `SUPPORT_EMAIL` is not needed on Trigger.dev).
   `EDITOR_ASSETS_DIR` (folder with fonts/ music/ sfx/) is only needed if the assets copied into the jobs deploy are not found.

### 4. Resend (email, free)
1. resend.com > sign up > API Keys > Create -> `RESEND_API_KEY`.
2. `EMAIL_FROM=onboarding@resend.dev`.
3. Limit: without your own domain, Resend only delivers to the email you signed up with. Fine for testing alone. `OPS_EMAILS` = that same address.

### 5. Paddle sandbox (fake payments, free)
1. sandbox-vendors.paddle.com > sign up.
2. Developer Tools > Authentication: API key -> `PADDLE_API_KEY`; client-side token -> `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`. Set `PADDLE_ENV=sandbox`.
3. Catalog > Products: create Starter ($29 monthly, $290 yearly), Pro ($49, $490) and Studio ($99, $990), plus 3 one-time credit packs (10 / 30 / 90 videos). Copy each price id (`pri_...`):
   - `PADDLE_PRICE_CHEAP_MONTHLY`, `PADDLE_PRICE_CHEAP_YEARLY` (Starter)
   - `PADDLE_PRICE_PRO_MONTHLY`, `PADDLE_PRICE_PRO_YEARLY`
   - `PADDLE_PRICE_STUDIO_MONTHLY`, `PADDLE_PRICE_STUDIO_YEARLY`
   - `PADDLE_PRICE_PACK10`, `PADDLE_PRICE_PACK30`, `PADDLE_PRICE_PACK90`
4. Developer Tools > Notifications > New destination: URL `https://<vercel-url>/api/webhooks/paddle`, tick all subscription, transaction and adjustment events. Copy the secret -> `PADDLE_WEBHOOK_SECRET`.
5. Test card: 4242 4242 4242 4242, any future date, any CVC.

### 6. Zernio (posts to TikTok / YouTube Shorts / Instagram)
1. zernio.com > sign up. The first 2 connected accounts are free.
2. Settings > API keys: create -> `ZERNIO_API_KEY` (starts `sk_`).
3. Register the webhook once: `POST https://api.zernio.com/v2/webhooks` with header `Idempotency-Key: <any unique text>` and body `{ "name": "bloxreel", "url": "https://<vercel-url>/api/social/webhook", "events": ["account.disconnected"] }`. It must be v2: v1 webhooks are signed differently and get refused. The response returns a signing secret -> `ZERNIO_WEBHOOK_SECRET`.
4. Test with at most 2 social accounts total, or you hit the paid tier.
5. Empty `ZERNIO_API_KEY` = demo mode (sample accounts, nothing is posted).

### 7. Generated secrets
`HASH_PEPPER` is a random salt. In PowerShell:
```
$b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { '{0:x2}' -f $_ })
```
Paste the output as `HASH_PEPPER`. Never change it later (it would break trial-abuse checks).

### What works without Anthropic / Higgsfield
Leave `ANTHROPIC_API_KEY`, `HIGGSFIELD_KEY`, `HIGGSFIELD_SECRET` empty. Videos are plain ffmpeg edits of the user's real gameplay: no AI-written plans, no AI intro clips. `AI_DAILY_ALERT_USD` can stay empty.

### Leave empty for now
`UPSTASH_*`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET`, `SENTRY_*`, `NEXT_PUBLIC_POSTHOG_*`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `KILL_SWITCH`. The app runs without them.

---

## B) Full launch setup (later)

- **Storage:** switch to Cloudflare R2. Make an R2 bucket, create an API token, set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, and **unset** `STORAGE_S3_ENDPOINT` and `STORAGE_S3_REGION` (web + Trigger.dev). Add a bucket CORS rule: allow PUT from your site origin, expose header `ETag`.
- **Installer address:** before any release build set the GitHub variable: `gh variable set BLOXREEL_API --body https://<domain>`. Without it the desktop build fails.
- **Sign-in mail:** Supabase sends the codes. Set Resend SMTP and a template with `{{ .Token }}` in Supabase > Auth (see [LAUNCH.md](../LAUNCH.md)).
- **Paddle live:** create the live Paddle account under the owner's company (taxes and liability), redo products, prices, webhook in live mode, set `PADDLE_ENV=production` with live keys.
- **Domain + email:** buy a domain, point it at Vercel, set `NEXT_PUBLIC_SITE_URL`. Add the domain in Resend and add its DNS records (SPF, DKIM) plus a DMARC record. Set `EMAIL_FROM` to an address on it.
- **AI:** add `ANTHROPIC_API_KEY`, `HIGGSFIELD_KEY` (key id) and `HIGGSFIELD_SECRET`, on Vercel **and** Trigger.dev. For the voice: `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID`, on Vercel only (Starter plan or higher, set a spend limit on the key; pick a voice from the Voice Library, not a Default voice: those end on 2026-12-31). Without them videos tell the story with words on screen only. Higgsfield: console.higgsfield.ai > create an API key, add balance, then Settings > turn on **Exclude data from training**. Apply the migration `20261216980000_ai_intros.sql` first. While live Paddle runs without the Higgsfield keys, Pro and Studio can't be bought and Sentry reports it. Details: [HIGGSFIELD.md](HIGGSFIELD.md). Also set `AI_DAILY_ALERT_USD`. The budget per user follows the plan (`packages/shared/src/plans.ts`).
- **Protection and monitoring:** Upstash (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`), Sentry (`SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`), PostHog (`NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`), Cloudflare Turnstile (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET`), Google One Tap (`NEXT_PUBLIC_GOOGLE_CLIENT_ID`). The Turnstile secret, and the Google client ID and secret, also go into Supabase Auth. Use a US region Sentry project (the site blocks EU Sentry addresses in the browser).
- **Desktop app signing:** Windows code-signing certificate (otherwise SmartScreen warns users); Apple Developer account, $99/year, for signing and notarizing the Mac build.
- **Zernio paid:** after the 2 free accounts, Zernio charges per connected account per month in tiers ($6 / $3 / $1 per account, cheaper at higher volume). Every user connects 3 socials = 3 accounts, so each user costs roughly $3 to $18 a month before any video cost. Put this in the plan prices before setting them.
