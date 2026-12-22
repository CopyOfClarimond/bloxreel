# Launch: what to buy and where the keys go

Everything below is bought once by the business owner, then the keys go in with one helper:

```
powershell -ExecutionPolicy Bypass -File scripts\paste-keys.ps1 -Launch
```

It asks for each key in turn: click "copy" on the site, press Enter. Type `s` to skip one. Keys are never shown.
Then send them to the live site (sends every filled key, replacing old ones, then redeploys):

```
powershell -ExecutionPolicy Bypass -File scripts\sync-vercel.ps1
```
Then tell Claude "launch keys are in" and it wires the rest (webhooks, job settings, rebuild of the app).

## Must have to open

| What | Cost | What to do there | Keys it gives |
|---|---|---|---|
| **Domain** (Cloudflare Registrar or Namecheap) | ~$10/yr | Buy it and point it at the site on Vercel | `NEXT_PUBLIC_SITE_URL` |
| **Resend** | free to 3k emails/mo, then $20/mo | Add the domain and copy the DNS records it shows into the domain. Without this, sign-in codes reach only the account owner | `RESEND_API_KEY`, `EMAIL_FROM` |
| **Paddle live** | 5% + 50c per sale, no monthly | See "Paddle setup" below | `PADDLE_API_KEY`, `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`, `PADDLE_WEBHOOK_SECRET`, the 9 `PADDLE_PRICE_*` |
| **Anthropic** (console.anthropic.com) | pay per use, plan for ~$0.17 per video (one real test on 2026-12-22; older estimate was 8c) | Add $20 credit and set a monthly spend limit in the console | `ANTHROPIC_API_KEY` |
| **Higgsfield** (AI intros on Pro and Studio) | pay per use, ~$0.50–1.50 per AI intro | Make an API key and add balance. Without it, live Paddle sells only Starter and packs: Pro and Studio cannot be bought | `HIGGSFIELD_KEY`, `HIGGSFIELD_SECRET` |
| **Zernio** paid plan | $1–6 per connected social account/mo | Buy the paid plan (posting for more than 2 accounts) and make an API key | `ZERNIO_API_KEY` |
| **Trigger.dev** | check the site | Project > Production > API Keys: copy the secret key | `TRIGGER_SECRET_KEY` (starts `tr_prod_`) |
| **Supabase Pro** | $25/mo | Upgrade the project (backups, no pausing, more storage) | none new |
| **Vercel Pro** | $20/mo | Upgrade: the free plan is not for commercial use | none |
| **Company details** | no purchase | Have the registered company name, postal address and support email ready | `COMPANY_NAME`, `COMPANY_ADDRESS`, `SUPPORT_EMAIL` |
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
| **Sentry** | free plan | Make a project (error alerts) and copy its DSN | `SENTRY_DSN` |
| **Upstash** | free plan | Make a Redis database (abuse limits) | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` |
| **Turnstile** (Cloudflare) | check the site | Add the domain as a site (blocks bots) | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` |
| **PostHog** | check the site | Make a project (analytics) | `NEXT_PUBLIC_POSTHOG_KEY` |

## Optional

| What | Cost | What to do there | Keys it gives |
|---|---|---|---|
| **Google sign-in** (Google Cloud) | free | Make a client ID ("Continue with Google" button) | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` |
| **Apple Developer account** | $99/yr | Join, to sign the Mac app | none to paste, Claude wires it into the app build |

## What Claude does after the keys are in

1. Webhooks: Paddle and Zernio.
2. Job settings on Trigger.dev.
3. Rebuild of the app.
4. One real test payment (the owner pays it), checked and then refunded.
