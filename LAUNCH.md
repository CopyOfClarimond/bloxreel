# Launch: what to buy and where the keys go

## Before the keys (only the owner can)

1. Choose the final name and domain. Buy the domain.
2. Buy or upgrade everything in the tables below. Set a monthly spend limit where you can.
3. Add the domain in Resend and copy its DNS records (and a DMARC record) into the domain.
4. Legal: a lawyer checks the Terms and Privacy pages, name/trademark search, permission for the Roblox bacon avatar, DMCA agent, contract.
5. Paddle (see "Paddle setup"). Paddle only approves a live site that shows pricing, terms, refund and privacy pages with the company details. So the domain and company details go live first.
6. Be ready to log in to Supabase, Vercel, Trigger.dev, GitHub and the domain registrar.
7. Paste the keys:

```
powershell -ExecutionPolicy Bypass -File scripts\paste-keys.ps1
powershell -ExecutionPolicy Bypass -File scripts\paste-keys.ps1 -Launch
```

The first command is for the Supabase and storage keys (skip it if they are already in). The second is for the launch keys.
Click "copy" on the site, press Enter. Type `s` to skip one. Keys are never shown. Then say "keys are in".

**The script does not ask for these:**

| Value | What to do |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `R2_BUCKET` | Put them in `apps/web/.env.local` by hand |
| `HASH_PEPPER` | It may already be on Vercel. Never make a new one if so. If there is none, see `docs/SETUP.md` section 7 |
| `ZERNIO_WEBHOOK_SECRET` | Claude makes it (step 6) |
| `NEXT_PUBLIC_POSTHOG_HOST` | Only for an EU PostHog project (the default is US) |
| Turnstile secret | The script asks for it, but it also goes into Supabase Auth |
| Google client secret | Goes into Supabase Auth with the client ID. The ID alone gives a broken button |
| Sentry | Make the project in the US region. An EU address loses browser errors |

## Log in once (only the owner can)

Run each one in a terminal and finish the login in the browser. Do this after the accounts below exist.

| What | Command | When |
|---|---|---|
| Trigger.dev | `npx trigger.dev@latest login` | Any time. Without it the background jobs cannot be put live |
| Supabase | `npx supabase login` | After Supabase Pro is bought. Nothing in the live database changes before that |
| Vercel | `npx vercel login` | Only if Claude says it is logged out |
| GitHub | `gh auth login` | Only if Claude says it is logged out |

## After "keys are in" (Claude does this)

"OK" means: ask the owner first. "Login" means: the owner logs in first.

| # | Do | Good when |
|---|---|---|
| 1 | `node scripts/launch-check.mjs` | It says READY |
| 2 | `npm ci`, then `npm run typecheck`, `npm test`, `npm run lint`, `npm run build` | All pass |
| 3 | Login. `npx supabase login`, `npx supabase link --project-ref <ref>`, `npx supabase migration list` | The list shows |
| 4 | Back up the database, mark the applied ones and the skipped one (see "Migration markers"), then `npx supabase db push` | Both lists match. **The database goes before the website:** the site needs `20261228000000_revisions.sql`, `20261228100000_plan_features.sql` and `20261228200000_fixes.sql` |
| 5 | OK. Supabase: private bucket `videos` (200 MB file limit), Auth settings (see "Supabase mail") | A code reaches an address that is not the owner's |
| 6 | OK. Make the Zernio webhook (`docs/SETUP.md` section 6, must be v2). Save the secret as `ZERNIO_WEBHOOK_SECRET`, do not show it | A secret comes back |
| 7 | `node scripts/sync-trigger.mjs`. Login, then in `packages/jobs`: `$env:TRIGGER_PROJECT_REF="proj_..."; npx trigger.dev@latest deploy` | 17 tasks, 10 schedules, a `dispatch` run works, one `render-trial` finds fonts and music |
| 8 | Login. `scripts\sync-vercel.ps1 -NoDeploy`. Add the domain in Vercel and set DNS (grey cloud) | No key failed, `https://<domain>` opens safely |
| 9 | `gh variable set BLOXREEL_API --body https://<domain>` (**before** any push to main) | `gh variable list` shows it |
| 10 | OK. Merge `launch/bug-sweep` into main and push. If nothing deploys: `scripts\sync-vercel.ps1` | The new site is live, no "Demo" badge |
| 11 | Watch the installer build (`gh run watch`) | `/download/BloxReel-Setup.exe` works logged out, the app opens `https://<domain>/link` |
| 12 | Only now: turn on CAPTCHA in Supabase Auth with the Turnstile secret | Sign-in still works |
| 13 | Owner signs up. Run `update public.profiles set is_admin = true where email = '<owner>'` | `/admin` opens |
| 14 | Full test: sign up, link PC, film, upload, recipe, render, connect a social account, approve, post | The video is posted, stats show. If upload to Supabase fails, move to R2 |
| 15 | Owner pays one real purchase, Claude checks it, owner refunds it | Unused videos expire after the refund |
| 16 | Kill switch is off, Sentry gets a test error, alert mail arrives | All yes |

### The big check once the keys work

Never tested for real until now, because the keys were missing. Claude tests each one and fixes what breaks:

| Service | Test | Good when |
|---|---|---|
| Resend | Sign up with an address that is not the owner's | The code arrives and is not in spam |
| Anthropic | Make one video, then a batch of 7 | The stories come from the AI, the cost per video is noted in COSTS.md |
| ElevenLabs | Listen to one video | The voice is there and fits |
| Paddle | Buy each plan and one pack in the sandbox, then one real purchase and refund | Plan, videos left and refund are right; a webhook sent twice counts once |
| Zernio | Connect TikTok, YouTube and Instagram, post one private or unlisted video to each | It is posted once, at the right time, and the stats come back |
| Trigger.dev | Run every task once | No task fails |
| Supabase | Restore a backup into a test project | The data is there |
| Phone | Sign up, watch, approve and pay on a real iPhone and a real Android | Nothing is cut off |

Posting anything public: ask the owner first.

### Migration markers

Checked on 2026-12-28: live has only the first three migrations. `20261220000000` is skipped on purpose (it deletes four tables, and the owner wants nothing deleted). So **before** the push, mark all four as applied:

```
npx supabase migration repair --status applied 20261211000000 20261211010000 20261211020000 20261220000000
```

If files were pasted into the SQL Editor before, `db push` will run them again. First check which are already there. In file order:
table `profiles`; table `app_settings`; column `profiles.zernio_profile_id`; index `posts_status_slot`; column `games.studied_at`; column `lessons.weight`; table `rate_hits`; column `profiles.email_token`; function `plan_now`; table `batches` is **gone**; trigger `block_signups` on `auth.users`; function `ai_left` with "pack" in its text; column `social_accounts.connected_at`; function `start_revision` (`20261228000000`); function `games_to_learn` (`20261228100000`); function `move_game_posts` (`20261228200000`).
For each one present: `npx supabase migration repair --status applied <version>`, then push again. Never push `20261220000000`: it stays marked as applied.

### Supabase mail

Sign-in codes are sent by Supabase, not by our app. In Supabase > Auth:

- Site URL `https://<domain>`, redirect `https://<domain>/auth/callback`.
- Custom SMTP: Resend (copy the host, port and user from Resend > SMTP, the password is the Resend API key).
- Email template shows the code `{{ .Token }}` and the link.
- Code: 6 digits, 10 minutes.

### Check these four by hand

The check script cannot see them:

1. What is really on Vercel and Trigger.dev.
2. The GitHub variable `BLOXREEL_API`.
3. The Supabase dashboard settings.
4. Which migrations are applied.

### Also know

- Storage: clips can stay on Supabase or move to Cloudflare R2; the Privacy page covers both. After a move, delete `STORAGE_S3_ENDPOINT` on Vercel and Trigger.dev by hand (the scripts never delete keys).
- TikTok: ask Zernio in writing whether posting without a tap per video (autopilot) is allowed. Until they say yes, tell customers to approve TikTok videos themselves.
- The installer is not signed yet. A manual run of the desktop workflow, from any branch, replaces the public installer.
- The download link only works logged out if the GitHub repo is public. Otherwise host the file and set `DESKTOP_DOWNLOAD_URL`.

## Must have to open

| What | Cost | What to do there | Keys it gives |
|---|---|---|---|
| **Domain** (Cloudflare Registrar or Namecheap) | ~$10/yr | Buy it and point it at the site on Vercel | `NEXT_PUBLIC_SITE_URL` |
| **Resend** | free to 3k emails/mo, then $20/mo | Add the domain and copy the DNS records it shows into the domain. Without this, sign-in codes reach only the account owner | `RESEND_API_KEY`, `EMAIL_FROM` |
| **Paddle live** | 5% + 50c per sale, no monthly | See "Paddle setup" below | `PADDLE_API_KEY`, `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`, `PADDLE_WEBHOOK_SECRET`, the 9 `PADDLE_PRICE_*` |
| **Anthropic** (console.anthropic.com) | pay per use, plan for ~$0.33 per video (measured 2026-12-22: $0.19 to write it, the rest to plan it from the game's code) | Add $20 credit and set a monthly spend limit in the console | `ANTHROPIC_API_KEY` |
| **ElevenLabs** (the voice of the videos) | Starter plan ~$6/mo, ~$0.05 per video on top of it at API prices | Make an API key (only "Text to Speech", with a monthly limit). Add a young, fast English voice from the Voice Library to My Voices and copy its ID. Not a Default voice: those stop on 2026-12-31. Without it videos have no voice | `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` |
| **Zernio** paid plan | $1–6 per connected social account/mo | Buy the paid plan (posting for more than 2 accounts) and make an API key | `ZERNIO_API_KEY` |
| **Trigger.dev** | check the site | Project > Production > API Keys: copy the secret key | `TRIGGER_SECRET_KEY` (starts `tr_prod_`) |
| **Supabase Pro** | $25/mo | Upgrade the project (backups, no pausing, more storage) | none new (already pasted: `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `STORAGE_S3_REGION`) |
| **Vercel Pro** | $20/mo | Upgrade: the free plan is not for commercial use | none |
| **Company details** | no purchase | Have the registered company name, postal address and support email ready | `COMPANY_NAME`, `COMPANY_ADDRESS`, `SUPPORT_EMAIL`, `OPS_EMAILS` (your own email, for alerts) |
| **Legal check** | one-off | A lawyer checks the Terms and Privacy pages | none |

### Paddle setup

1. Get the company verified (name, address, bank).
2. Get the website approved.
3. Set the default payment link to `https://<domain>/app/billing`.
4. Make 6 plan prices and copy each price id:
   - Starter: $29 a month, $290 a year
   - Pro: $49 a month, $490 a year
   - Studio: $99 a month, $990 a year
5. Make 3 one-time pack prices and copy each price id: 10 videos $9, 30 videos $24, 90 videos $65.
6. Add a notification destination `https://<domain>/api/webhooks/paddle` with exactly these events:
   `subscription.created`, `subscription.activated`, `subscription.updated`, `subscription.canceled`, `subscription.paused`, `subscription.resumed`, `subscription.past_due`, `transaction.completed`, `transaction.payment_failed`, `adjustment.created`, `adjustment.updated`

## Strongly advised

| What | Cost | What to do there | Keys it gives |
|---|---|---|---|
| **Code signing for Windows** (Azure Trusted Signing) | ~$10/mo | Set up signing (removes "Windows protected your PC") | none to paste, Claude wires it into the app build |
| **Sentry** | free plan | Make a project (error alerts) and copy its DSN | `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN` (the script fills it from the same paste) |
| **Upstash** | free plan | Make a Redis database (abuse limits) | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` |
| **Turnstile** (Cloudflare) | check the site | Add the domain as a site (blocks bots) | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` |
| **PostHog** | check the site | Make a project (analytics) | `NEXT_PUBLIC_POSTHOG_KEY` |

## Optional

| What | Cost | What to do there | Keys it gives |
|---|---|---|---|
| **Google sign-in** (Google Cloud) | free | Make a client ID ("Continue with Google" button) | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` |
| **Apple Developer account** | $99/yr | Join, to sign the Mac app | none to paste, Claude wires it into the app build |
