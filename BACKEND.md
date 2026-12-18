# Backend spec: sign-ups, generations, uploads, posting, security

v2, 2026-12-11. Built on [PLAN.md](PLAN.md), [TOOL-SPEC.md](TOOL-SPEC.md) and [GROWTH.md](GROWTH.md).
Stack: Next.js/Vercel · Supabase (Postgres + Auth) · Trigger.dev · **Paddle** · Resend · Cloudflare (DNS + R2) · Upstash (rate limits) · Sentry (errors) · PostHog · Tauri.
**(verify)** = research disagreed or wasn't from the vendor's own docs. Check it before building that part.

---

## 1. Decided 2026-12-11

| # | Topic | Choice |
|---|---|---|
| 1 | Posting | Every video waits for approval → approved videos join the **Scheduled** list → posted one at a time on the game's schedule. Optional **autopilot** per game = auto-approve with the same saved settings every time |
| 2 | Video storage | Cloudflare R2 |
| 3 | Payments | Paddle (merchant of record: handles VAT/sales tax, refunds, chargebacks) |
| 4 | Desktop sign-in | Our own one-click device link; Supabase Auth stays the identity + session provider |
| 5 | Plan videos | Expire at the end of each month (no rollover). Pack videos don't expire while subscribed |
| 6 | Analytics | PostHog at launch, a small event set, 3 dashboards |

---

## 2. Research findings that shape the build

| # | Finding | What we do |
|---|---|---|
| 1 | **TikTok Direct Post rules:** creator info must be fetched before the post screen, the privacy level is picked by the user with no preselected value, and the commercial-content toggle must be shown. Unaudited apps post only to private accounts, 5 users / 24 h. | The approve screen has a TikTok section with those controls. Autopilot reuses the settings the user picked once. **Risk:** TikTok's reviewer may reject autopilot. Fallback: on autopilot only, TikTok videos go to the creator's TikTok inbox as drafts. |
| 2 | **YouTube:** about 100 uploads/day per app by default (verify). Testing-mode refresh tokens die after 7 days. `youtube.upload` needs Google OAuth verification. | Start the Google verification + quota extension as soon as posting works. |
| 3 | **Instagram:** Business/Creator account. Reels are posted from a public `video_url`. Daily limit is read from `content_publishing_limit` (verify 50 vs 100). Token lasts 60 days. | Signed R2 URL valid 1 h. Daily token refresh. |
| 4 | Vercel functions take ~4.5 MB request bodies max. | Video goes desktop → R2 directly via signed URLs. |
| 5 | Supabase's built-in email: ~2 emails/hour. | Resend SMTP before launch. |
| 6 | Higgsfield: prepaid, ~$0.07/s of output. Commercial use inside our product is allowed by their terms. | See [docs/HIGGSFIELD.md](docs/HIGGSFIELD.md). |
| 7 | Paddle webhooks are signed HMAC-SHA256 over `timestamp:raw body` (`Paddle-Signature` header). Sandbox and live have different secrets. | Verify on the raw body, before any JSON parsing. |
| 8 | Supabase Auth supports Cloudflare Turnstile CAPTCHA and per-IP rate limits (OTP default 30 or 360/h, verify). | Turn on Turnstile + tighten limits (section 11). |
| 9 | Vercel Firewall: DDoS mitigation, IP blocks and custom rules are free. Managed bot ruleset is on Pro. WAF rate-limit rules are paid per request. BotID deep checks cost $1 / 1,000. | Edge layer of the security plan (section 11). |

---

## 3. Accounts to create (all owned by the business owner's company)

| Service | For | Start cost |
|---|---|---|
| Supabase Pro | Auth, Postgres + RLS | $25/mo |
| Vercel Pro | Web, API, webhooks, firewall (Hobby forbids commercial use) | $20/mo |
| Trigger.dev | Posting, validation, stats, crons | $10–50/mo |
| Cloudflare | DNS, R2, Turnstile | ~$1–5/mo |
| Resend | Auth + lifecycle emails (SPF/DKIM/DMARC on the domain) | free → $20/mo |
| Paddle | Plans, packs, checkout, tax | 5% + 50¢ per sale (verify) |
| PostHog | Funnels, retention | free tier |
| Upstash Redis | Rate limits (`@upstash/ratelimit`) | free: 500K commands/mo |
| Sentry | Errors in web, jobs, desktop | free: 5K errors/mo, 1 user |
| Anthropic / Higgsfield | AI | per use |
| Google Cloud | OAuth client for sign-in (One Tap) | free |
| Zernio | Posting API for TikTok, YouTube Shorts, Instagram Reels (holds the social tokens) | per connected account |
| Azure Trusted Signing | Signing the Windows installer | ~$10/mo |

**Paddle checks the business before it can sell** (live website, pricing, Terms, Refund Policy, Privacy). It also has an acceptable-use list; confirm AI video tools are allowed (verify). Apply early, in parallel with the platform reviews.

---

## 4. Architecture

```
Desktop (Tauri)                    apps/web (Vercel + Firewall)            jobs/ (Trigger.dev)
 device token ───────────────────> /api/desktop/*  ── Claude, Higgsfield    validate-video, generate-hook
 Studio MCP (allowlisted)          /api/webhooks/* (Paddle, Higgsfield)     publish-post, pull-stats
 ffmpeg edit                       server actions (dashboard)                lifecycle, cleanup, spend-watch
 PUT parts ──> R2 (private, signed URLs only) <──────────────────────────── read for posting
                                   Supabase (Postgres + RLS + Auth) <──────> jobs
```
- The browser **reads** its own rows through RLS. **All writes** go through server actions / route handlers (service role, after checks).
- The desktop talks only to `/api/desktop/*` with its device token. It has no Supabase key and no other secrets.

---

## 5. Sign-up and sign-in

### Website (Supabase Auth)
- **Google** (big button + One Tap via `signInWithIdToken`), and **email 6-digit code** (`signInWithOtp` → `verifyOtp`). The email shows the code and a backup link. No passwords.
- Turnstile (invisible) on the email-code request, passed as `captchaToken`.
- `/auth/callback` swaps the PKCE code for a session (`@supabase/ssr`, httpOnly cookies).
- A DB trigger creates `profiles` on first sign-in.
- Google sign-in asks for `openid email profile` only. YouTube scopes come later on a separate client.
- AuthCard copy: "Email me a code" → 6-box code screen (auto-submit, paste, resend in 30 s, shake on wrong).
- Phone sign-ups: `POST /api/send-download-link` emails the PC download link (Turnstile + 3/day).

### Desktop app (our own device link)
1. `POST /api/desktop/device/start {install_id, device_name}` → `{device_code (32 random bytes), user_code "ABCD-EFGH", verify_url}`. 10-min expiry.
2. The app opens `/link?code=ABCD-EFGH`. If the browser is already signed in, it's one **Approve** click ("Link *Alex's PC*?").
3. The app polls `/api/desktop/device/poll` every 3 s (`slow_down` if faster) → after approval: **device token** (32 random bytes). Only its SHA-256 is stored.
4. Token kept in the OS keychain. Sent as `Authorization: Bearer` + `X-Install-Id`. The server checks both, so a stolen token alone from another install fails.
5. Dashboard → **Devices**: list, last seen, Revoke. "Sign out everywhere" revokes all devices + Supabase sessions.

---

## 6. Database (supabase/migrations)

All tables have RLS on, owner-only `select`, and no client writes.

| Table | Key columns | Notes |
|---|---|---|
| `profiles` | id, email, adult_confirmed_at, paddle_customer_id, trial_used_at, upload_strikes, blocked_at, deleted_at | |
| `subscriptions` | paddle_subscription_id, plan (`cheap`/`pro`/`studio`), status (`active`/`past_due`/`paused`/`canceled`), current_period_end | Written only by the Paddle webhook |
| `credit_ledger` | delta, bucket (`plan`/`pack`/`trial`/`referral`), reason, **ref unique**, expires_at | Balance = sum of unexpired rows |
| `devices` | name, install_id, token_hash, last_seen_at, revoked_at | |
| `device_codes` | device_code_hash, user_code, user_id, approved_at, expires_at, attempts | |
| `trial_claims` | email_hash, install_id_hash, universe_id, ip_prefix_hash | Survives account deletion, so there's only one claim (3 free videos) per person/PC/game |
| `games` | universe_id, place_id, name, profile jsonb, settings jsonb, ownership_confirmed_at | unique (user_id, universe_id) |
| `game_post_settings` | game_id, platforms[], times[], per_day, timezone, autopilot, tiktok jsonb (privacy, comments, duet, stitch, commercial) | Settings for the schedule + autopilot |
| `lessons` | game_id, text, evidence jsonb, confidence, retired_at | Learning loop |
| `batches` | game_id, status, requested, made | Max 1 running batch per user |
| `videos` | batch_id, game_id, type, recipe jsonb, status, master_key, preview_key, bytes, duration_s, is_trial, has_ai, error | `reserved → recording → uploading → validating → ready → awaiting_approval → approved → posted` (or `failed`, `refunded`, `rejected`) |
| `posts` | video_id, social_account_id, platform, title, caption, hashtags, platform_opts jsonb, slot_at, status, platform_post_id, attempts, last_error, run_id | One per video × platform |
| `social_accounts` | platform, platform_user_id, handle, zernio_account_id (unique), status | Tokens are held by Zernio, we store none. `zernio_account_id` is not readable by users (column-level grant). `profiles.zernio_profile_id` (unique) is the user's Zernio profile, own-row select only |
| `post_stats` | post_id, checkpoint (`24h`/`72h`/`7d`), metrics jsonb | |
| `ai_usage` | user_id, video_id, provider, model, tokens_in, tokens_out, seconds, cost_usd | Cost per video + spend caps |
| `moments` | video_id, clip_key, start_s, end_s, signals jsonb, heuristic_score, ai_score, used | Viral-moment candidates (FORMATS §3) |
| `hooks` | structure, template, needs, platforms, uses, wins | Server-side hook library + win stats (FORMATS §5) |
| `ai_jobs` | video_id, provider, external_id, secret_hash, status, result_key | Higgsfield jobs |
| `referrals` | code, referrer_id, referred_id, rewarded_at | 5 + 5 after the friend's first payment |
| `email_log` | user_id, kind, ref, sent_at, unique (user_id, kind, ref) | No double emails |
| `billing_events` | event_id pk, type, occurred_at, processed_at | Paddle webhook dedupe + ordering |
| `audit_log` | user_id, action, ip_hash, meta, at | Sign-ins, device links, token connects, deletions, admin actions |

### Credit functions (`security definer`, callable only by the service role)
- `reserve_video(user, video_id)`: locks the profile row and takes 1 from `plan` (soonest expiry first), then `pack`, then `trial`. It writes `ref='video:'||id`, or raises `no_credits`. Atomic, so a double-click or two tabs can't spend twice.
- `refund_video(video_id)`: `ref='refund:'||id`, at most once.
- `grant(user, n, bucket, ref, expires_at)`: called by the billing webhook. Plan grants expire at `current_period_end` (**no rollover**). Packs: `expires_at = null`. On cancel, they expire 30 days after the subscription ends.

---

## 7. Generation flow ("Make videos")

```
Desktop                                     Server
1 POST /api/desktop/batches {game_id, count}
                                            auth device · not blocked · ownership confirmed
                                            rate limit · 1 running batch · count ≤ 14
                                            user + global AI spend cap · kill switch
                                            reserve_video() × count (stops at 0)
                                            Claude plans recipes (profile + lessons, 80/20 explore)
                                            (Pro AI intros are made after the upload, see below)
  <- {videos:[{id, recipe}]}
2 POST /api/desktop/agent/step {video_id, tool_results[]}   (loop)
                                            server-built prompt + allowlisted tools only
                                            max steps + max $ per video; ai_usage logged
  <- {tool_calls[]} | {done, edit_plan}
3 ffmpeg edit locally → master.mp4 (+ preview.mp4 watermarked, trial only)
  Pro: the AI intro is joined on the server after validation, not on the PC
4 upload (section 8)
5 POST …/complete → validate-video      |   POST …/fail {reason} → refund_video()
```
- **Allowlist on both sides:** the server only returns allowed tool names; the desktop refuses anything else. `save_place`, `insert_asset`, script edits can never run. The **only** `execute_luau` call allowed is injecting our own hash-checked **Director** script into a Play session (FORMATS.md §2). Claude never writes code that runs in Studio; it sends Director commands.
- **Stale work:** `cleanup` refunds videos stuck in `reserved`/`recording` for 3 h.
- **Higgsfield:** made on the server after the upload passed its checks (`make-intro`, polling, no webhook). Failed or refused → normal video. See [docs/HIGGSFIELD.md](docs/HIGGSFIELD.md).
- **Free video (rendered on our server, not the PC):** for the trial only, the desktop uploads the raw clips + the edit plan, and the `render-trial` task (Trigger.dev, ffmpeg) renders both files. So the **clean master never exists on the user's PC** before they pay. Costs about 1–3¢ per trial. Paid videos are still edited on the PC.
- **Preview protection** (honest limit: a phone camera pointed at the screen can't be stopped, so the goal is making copies worthless):
  - 540p only, with a semi-transparent "FREE PREVIEW · BloxReel" watermark across the middle that jumps position every 2 s (can't be cropped out), plus a tiny burned-in account code (traceable if leaked).
  - Desktop app plays it in a window with Windows **capture protection** (`WDA_EXCLUDEFROMCAPTURE`, Tauri content protection): OBS, Snipping Tool, Discord and Teams capture a blank window (Windows 10 2004+; verify per build).
  - Web plays it streamed from a 15-min signed URL, no download button, no right-click menu, `controlsList="nodownload"`.
  - Multi-account farming is already blocked by `trial_claims` (one claim of 3 free videos per email, PC and Roblox game).
- **Free video:** allowed only if `trial_used_at` is null **and** none of email hash / install_id / universe_id has a `trial_claims` row. The master stays locked; only the preview gets signed URLs until the user pays.

---

## 8. Uploads (desktop → R2)

1. `POST /api/desktop/videos/:id/upload {bytes, sha256, kind}`. The server checks: the video is the caller's, status `recording`, bytes ≤ 200 MB (preview ≤ 30 MB), and the user's stored bytes + this ≤ storage quota. It creates an R2 multipart upload at a **server-made key** `u/{user}/v/{video}/{kind}.mp4` and signs exactly `ceil(bytes / 10 MB)` part URLs (max 20). Content-Type is fixed to `video/mp4` and the URLs are valid 1 h.
2. The desktop uploads parts and keeps progress on disk. Resume: `GET …/upload` lists done parts, and the app re-sends only the missing ones.
3. `POST …/upload/complete {parts}` → server completes → `HeadObject`: real size must equal the declared size, otherwise delete + strike.
4. `validate-video` (Trigger, ffmpeg): ffprobe + magic bytes → MP4 / H.264 / AAC, 9:16, ≤1080×1920, 15–60 s. Fail → delete file, refund, `upload_strikes += 1`.
5. Pass → `ready` → Claude writes per-platform title/caption/hashtags → `awaiting_approval` (or straight to `approved` on autopilot) → batch-ready email + bell.
- R2 lifecycle: abort incomplete multipart uploads after 1 day (verify the rule exists; otherwise `cleanup` lists and aborts them). Previews and unposted masters are deleted at 30 days, and posted masters 30 days after the last post. Unpaid free video: deleted at day 7 (GROWTH §4).

---

## 9. Approve → schedule → post

**Approve screen (per game, "To approve" tab)**
- Each video plays in a 9:16 player. Title/caption/hashtags per platform are editable (length-capped per platform).
- TikTok section: creator name + avatar from `creator_info`, **privacy dropdown with no default**, comments/duet/stitch toggles (greyed out if the creator turned them off), commercial-content toggle (off by default), and TikTok's consent line. The post button stays disabled until privacy is picked.
- Buttons: **Approve**, **Delete**, and **Approve selected** (bulk: one TikTok privacy pick applies to all selected).
- First approve on a game asks: "Save these as this game's posting settings?" → that's what autopilot uses.

**Scheduled list**
- Approved videos get the **next free slot** from `game_post_settings` (times, per_day, timezone, platforms). Default: 1/day at the platform's smart default time.
- Drag to reorder, unschedule, or "post now". Changing settings re-slots everything not yet posted.
- Runway = number of scheduled slots left. It drives the "3 days of posts left" alerts (GROWTH §5).

**Autopilot (optional, per game):** a ready video is auto-approved with the saved settings and slotted. It's turned on in game Settings, and needs one manual approve first so the settings exist.

**Publishing (Trigger.dev)**
- On slotting: `publish-post` with `{delay: slot_at, idempotencyKey: 'post:'+id}`. Re-slot = `runs.cancel` + new run.
- At run time: platform limit check (IG `content_publishing_limit`, TikTok `creator_info` + max duration, our YouTube daily counter) → adapter publish → save id → schedule stats at +24 h / +72 h / +7 d.
- Retries: 3 with backoff on 5xx/network. **Auth errors don't retry**: status `needs_reconnect`, email + bell, and the post stays queued (never lost).
- AI videos: YouTube `containsSyntheticMedia=true`, TikTok `is_aigc=true`.

### All background jobs (Trigger.dev)

| Task | When | Does |
|---|---|---|
| `render-trial` | free video clips uploaded | Server ffmpeg render of preview + master (trial only) |
| `validate-video` | upload complete | ffprobe checks → ready → captions → approve list |
| `make-intro` | upload checks passed | Pro AI intro: make the clip, join it, move the video on |
| `publish-post` | delayed to the slot | publish + schedule stats |
| `pull-stats` | +24 h, +72 h, +7 d | stats → `post_stats` |
| `study-game` | weekly + 72 h after a batch | Claude ranks winners/losers → `lessons` |
| `refresh-tokens` | daily | Zernio refreshes tokens; dead accounts (webhook `account.disconnected`) → `needs_reconnect` + email |
| `lifecycle` | hourly | app not linked 1 h/24 h · free video unpaid 1 h/24 h/day 5 (deleted day 7) · runway ≤3 days · stopped posting · videos unused 7 days before month end · win-back day 30. Checks `email_log`, stops once the user acts |
| `renewal-reminder` | daily | Email 3 days before every renewal (paywall promise, GROWTH §4) |
| `weekly-report` | weekly | Views this week, best video, next batch plan |
| `spend-watch` | hourly | AI spend vs alert line → email the owners |
| `cleanup` | daily | refund stale reservations, delete expired files, abort stuck uploads, expire device codes |

### Platforms

Platform apps, OAuth and token refresh are handled by Zernio. The scopes and token lifetimes below are Zernio's concern, kept as reference for limits.

| Platform | Scopes | Tokens | Upload |
|---|---|---|---|
| YouTube | `youtube.upload`, `youtube.readonly`, `yt-analytics.readonly` | 1 h access, refresh (7 days in Testing) | Resumable, streamed from R2 |
| TikTok | `user.info.basic`, `video.publish`, `video.upload`, `video.list` | 24 h / 365 d | `FILE_UPLOAD` chunks 5–64 MB from the worker (no domain verification needed) |
| Instagram | `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_insights` | 60 d, daily refresh | Container from a signed R2 URL (1 h) → poll → `media_publish` |

- `/api/social/[platform]/connect` (state + PKCE in an httpOnly cookie, 10 min) → `/callback` → Zernio connect → upsert `zernio_account_id`.
- One Zernio adapter in `packages/platforms/` with `publish / stats / revoke`.

---

## 10. Billing (Paddle Billing)

- **Catalog:** `cheap` (Starter) $29, `pro` $49, `studio` $99 monthly (+ yearly for each at 10 months' price), credit packs as one-time prices. All numbers: `packages/shared/src/plans.ts`.
- **Switching:** up = `prorated_immediately`, and the webhook calls `grant_upgrade_credits` (the extra videos for the days left, once per plan and month). Down = `do_not_bill`: at once, no charge, no money back.
- **Limits per plan:** games in `add_game` (adding) and `mayFilm` (filming), social sets in `social_sets` / `approve_videos`, AI intros in `claim_ai_intro`, AI budget in `ai_left` / `ai_hold`. Migration `20261219000000_pricing.sql`.
- **Checkout:** Paddle.js overlay opened from our paywall. Before it opens, our page shows the required **"I'm 18 or older" checkbox** (Paddle checkout can't add custom checkboxes). The server stores `adult_confirmed_at` and passes `customData: {user_id}` to the checkout.
- **Webhook** `/api/webhooks/paddle`: verify `Paddle-Signature` on the raw body (5 s tolerance, live/sandbox secrets) → insert `billing_events` (skip duplicates) → handle:
  - `transaction.completed` + pack price → `grant(n,'pack', ref='txn:'+id)`
  - `transaction.completed` + subscription → `grant(plan_n,'plan', ref='txn:'+id, expires=period_end)`
  - `subscription.created/updated/paused/resumed/canceled/past_due` → upsert `subscriptions`. **Always re-fetch the subscription from the Paddle API** (events can arrive out of order).
- **Cancel page is ours** (GROWTH §5): one reason question → matching offer on the same page as **Cancel anyway**: pause 1–3 months (Paddle pause), switch to the next smaller plan, or cancel at period end. 2 clicks max.
- **Customer portal:** Paddle's hosted portal (session link from the API) for card, invoices and receipts.
- **Failed payments:** Paddle's built-in payment recovery/dunning (verify what's included). `past_due` keeps posting for 7 days, then batches stop. Scheduled posts already made still go out (their videos were paid for).
- **Refunds/chargebacks:** handled by Paddle. On `adjustment` events, take the matching unused credits back.
- Plan limits live once in `packages/shared/plans.ts`.

---

## 11. Security and abuse

### 11.1 Edge (before our code runs)
- **Vercel Firewall:** DDoS mitigation (free) + the managed bot ruleset (Pro). WAF rate-limit rules:

| Path | Limit per IP |
|---|---|
| `/api/*` (all) | 300 / min |
| `/auth/*`, `/api/send-download-link` | 20 / min |
| `/api/desktop/device/*` | 30 / min |
| `/api/webhooks/*` | not limited (signature checked); Paddle's IP allowlist on top |

- **Cloudflare:** DNS only (grey cloud) for the Vercel app, since Vercel advises against a second proxy in front. R2 + Turnstile come from Cloudflare.
- **Turnstile** (invisible) on: email-code request, send-download-link, device approve. **BotID** on checkout start and batch start if bots show up (paid per check, so off until needed).
- Kill switch: env `KILL_SWITCH=batches|signups|all` is read on every write route.
- **App-level limits (Upstash `@upstash/ratelimit`, sliding window), per user and per IP:** code send 5/h per email, batch start 10/day, upload URL 60/h, agent step 600/h, social connect 10/h, send-download-link 3/day, cancel/checkout 10/h. Fails closed for code send and batch start, open for reads.

### 11.2 Sign-in abuse
- Email code: 6 digits, 10-min expiry, 5 wrong tries → code dead. Sends limited to 1/60 s and 5/h per email, 20/h per IP (Supabase Auth rate limits + our `rate_hits`).
- Same answer for known and unknown emails ("We sent a code if…"), so no account enumeration.

### 11.2b Email abuse
- Domain set up with **SPF, DKIM and DMARC** (`p=quarantine`, then `reject`) so nobody can send mail as us. Auth/lifecycle mail on a `mail.` subdomain, separate from any future marketing mail, so one can't blacklist the other.
- **No user-typed text in emails** except their own game name, escaped, with URLs stripped. No display names in emails at all.
- No invite / share-by-email / contact-us-by-form features at launch (nothing for spammers to aim at). Support is a plain `mailto:`.
- Every email is triggered by the user's own action or account, with per-user daily caps. Bounces and complaints from Resend webhooks → stop mailing that address.
- Unsubscribe links carry a signed per-user token. Transactional mail (codes, receipts, post failures) has no unsubscribe; lifecycle mail does.
- Device link: `user_code` is 8 letters from a 20-letter alphabet with no look-alike letters (about 25 billion combinations), 10-min expiry, 5 approve tries/min per user. Polling at 3 s or slower.
- Email change needs codes to both old and new addresses. New device link and new social connect → "Was this you?" email.
- `audit_log` on every sign-in, device link, social connect and deletion.

### 11.3 Free video / credit abuse
- One claim of 3 free videos per email **and** PC install **and** Roblox game (`trial_claims`, kept after account deletion as hashes).
- Disposable-email domains can sign up but don't get the free videos (list in `packages/shared`).
- Soft cap: max 3 claims per IP /24 per day.
- Every paid action reserves a credit first (`reserve_video`). No credit = no Claude call, no Higgsfield call, no upload URL.
- Per-video caps: max agent steps, max tokens, max $. Per-user monthly AI $ cap. Global daily $ cap. **`spend-watch` cron** emails the owners when daily AI spend passes the alert line. Org spend limits are also set in the Anthropic + Higgsfield consoles.

### 11.4 Storage abuse ("free file hosting")
- **No upload without a reserved video**, so every byte stored costs the user a credit.
- Keys are server-made. Users never pick a path or filename.
- Size is locked three ways: declared size checked, part count fixed by the server, real size checked after upload (mismatch → delete + strike).
- Only valid videos survive: ffprobe + magic bytes. Anything else is deleted at once.
- Content-Type fixed to `video/mp4`, so a fake HTML/JS file can't render as a page from our storage.
- **Bucket is private.** No public URLs, no listing. Downloads only via signed GET URLs issued to the owner (15 min) or a platform (1 h), rate limited. Nobody can use it as a free CDN or hotlink.
- Per-user storage quota (e.g. 5 GB). Auto-deletes keep usage low (section 8).
- 3 upload strikes → uploads blocked + flagged for review.
- Incomplete multipart uploads are aborted after 1 day.

### 11.5 Our AI proxy
- The desktop never sends prompts. It sends `video_id` + tool results. The server owns prompts, models and tool lists, so the proxy can't be used as free Claude.
- Everything from the user's game (names, text, scripts) is wrapped as quoted data in prompts, never as instructions.
- Tool results are size-capped (e.g. 50 KB per step) and screenshots are capped in count and size.
- Claude's outputs are checked: tool names against the allowlist, captions against length + no-link rules.

### 11.6 Webhooks and outbound calls
- Paddle: signature on the raw body + timestamp tolerance + dedupe table.
- Higgsfield: no webhook; the job polls with our key and takes each job once.
- Result files: https only, no private addresses, no redirects, 100 MB cap. We never fetch user-supplied URLs.

### 11.7 Web app
- Server actions get Next.js's built-in Origin check. Our POST route handlers check `Origin` too. Cookies are httpOnly, Secure, SameSite=Lax.
- Every route validates input with **zod**. Max lengths on all text (captions, profile hints, game names).
- Headers: CSP (self + Paddle + PostHog + Turnstile + Google), `frame-ancestors 'none'`, HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- React escapes output. No user HTML is ever rendered.
- RLS tests in CI: user A can't read user B's rows on every table.

### 11.8 Secrets and tokens
- Paid keys only in Vercel + Trigger env. Supabase service role only on the server.
- Social tokens: AES-256-GCM, key in env (`TOKEN_KEY`, versioned for rotation), never logged.
- Device tokens stored only as hashes. Revocable. Tied to the install id.
- Logs never include tokens, codes, emails in full, or signed URLs. Sentry is set to scrub them too (`beforeSend` + default PII off).

### 11.9 Desktop app
- Signed installer (Azure Trusted Signing) and **signed auto-updates** (Tauri updater with a signature key).
- The webview loads only bundled files. Strict CSP. No remote code.
- MCP allowlist enforced locally. Files live in the app data folder only.

### 11.10 Content and legal abuse
- At connect, the user ticks "I own or may promote this game" (timestamp stored).
- Posting only goes to social accounts the user connected through Zernio. We can't post to anyone else's account.
- ToS: no posting others' games, no harmful content. Repeated abuse → `blocked_at`.

---

## 12. Account deletion

`deleteAccount` → cancel the Paddle subscription → revoke + delete social tokens at each platform → revoke devices → delete R2 prefix `u/{user}/` → delete rows (cascade) → keep `trial_claims` hashes + billing records (law) → `auth.admin.deleteUser`. Signing up again works, but there's no second free video.

---

## 13. Analytics (PostHog)

- Cookieless mode, no banner. Identified only after sign-in, by user id (never by email).
- Server-side events from webhooks/jobs (reliable). Client-side only for page/UI steps.

| Event | Fired by | Answers |
|---|---|---|
| `signup_completed {method}` | auth callback | Sign-up conversion, Google vs code |
| `app_linked` | device approve | Install leak |
| `game_connected` | games insert | Onboarding |
| `onboarding_completed` | first free video ready | Activation |
| `generation_started {batch_size}` | batch start | Core use |
| `generation_completed {minutes}` | validate pass | Speed |
| `generation_failed {reason}` | fail / refund | Reliability |
| `paywall_viewed` | paywall | Paywall conversion |
| `subscription_started {plan, interval}` | Paddle webhook | Paid conversion |
| `subscription_cancelled {reason, offer_taken}` | Paddle webhook / cancel page | Churn + saves |
| `post_published {platform}` | publish-post | Product works |

Dashboards: **Acquisition** (visits → sign-ups → app linked), **Activation** (sign-up → game → first video → paid), **Retention** (D1/D7/D30 and weekly batch makers).

---

## 14. Env vars

```
# server only (web + jobs)
SUPABASE_SERVICE_ROLE_KEY  R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET
ANTHROPIC_API_KEY  HIGGSFIELD_KEY HIGGSFIELD_SECRET
PADDLE_API_KEY  PADDLE_WEBHOOK_SECRET  PADDLE_ENV
UPSTASH_REDIS_REST_URL UPSTASH_REDIS_REST_TOKEN  SENTRY_AUTH_TOKEN
ZERNIO_API_KEY  ZERNIO_WEBHOOK_SECRET  TURNSTILE_SECRET  RESEND_API_KEY  TRIGGER_SECRET_KEY
KILL_SWITCH  AI_DAILY_ALERT_USD  AI_USER_MONTHLY_CAP_USD
# public by design
NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY NEXT_PUBLIC_PADDLE_CLIENT_TOKEN
NEXT_PUBLIC_POSTHOG_KEY NEXT_PUBLIC_TURNSTILE_SITE_KEY NEXT_PUBLIC_GOOGLE_CLIENT_ID NEXT_PUBLIC_SENTRY_DSN
```
The desktop app holds none of these, only its device token.

---

## 15. Build order (M1 → M2)

1. **Foundation:** monorepo (`packages/shared`, `jobs`, `supabase`), migrations + RLS + RLS tests, Upstash rate limiter, Sentry, Supabase Auth in AuthCard (Google, One Tap, code), Turnstile, Resend SMTP, security headers, PostHog.
2. **Desktop link:** device routes, `/link`, Devices page.
3. **Credits + generation:** ledger, trial claims, batches, agent proxy, spend caps, kill switch. *(M1)*
4. **Uploads:** R2 multipart, validate-video, strikes, lifecycle, trial preview. *(M1)*
5. **Approve + schedule + post:** approve screen with TikTok controls, Scheduled list, slots, autopilot, adapters, publish-post → **record the demo video and submit TikTok / Google / Meta reviews the same week. Apply to Paddle in parallel.**
6. **Paddle:** paywall, 18+ checkbox, checkout, webhooks, cancel page, portal.
7. **Lifecycle + stats + learning:** emails, pull-stats, study-game, weekly report.
8. **Hardening:** craft-skill edge cases, firewall rules, load + abuse test, deletion flow.

---

## Sources
- TikTok: [Direct Post](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post) · [Media transfer](https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide) · [Content sharing guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines) · [Audit (3rd party)](https://www.outstand.so/blog/tiktok-content-posting-api)
- YouTube: [Quota and audits](https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits) · [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert) · [Private-upload change (3rd party)](https://qpost.dev/guides/youtube-api-uploads-private/)
- Instagram: [Content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing.md)
- Supabase: [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) · [CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha) · [OAuth 2.1 server](https://supabase.com/docs/guides/auth/oauth-server)
- Paddle: [Webhook signature verification](https://developer.paddle.com/webhooks/signature-verification)
- Vercel: [WAF rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) · [WAF pricing](https://vercel.com/docs/vercel-firewall/vercel-waf/usage-and-pricing)
- Cloudflare: [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- Higgsfield: [Webhooks](https://docs.higgsfield.ai/how-to/webhooks) · [API vs subscription (3rd party)](https://aliteq.com/higgsfield-api-vs-subscription)
- Trigger.dev: [Limits](https://trigger.dev/docs/limits)
