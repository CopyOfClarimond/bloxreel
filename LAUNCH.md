# Launch: what to buy and where the keys go

Everything below is bought once by the business owner, then the keys go in with one helper:

```
powershell -ExecutionPolicy Bypass -File scripts\paste-keys.ps1 -Launch
```

It asks for each key in turn: click "copy" on the site, press Enter. Type `s` to skip one. Keys are never shown.
Then send them to the live site (copies only the keys Vercel doesn't have yet, then redeploys):

```
powershell -ExecutionPolicy Bypass -File scripts\sync-vercel.ps1
```
Then tell Claude "launch keys are in" and it wires the rest (webhooks, job settings, rebuild of the app).

| # | Buy / sign up | Cost | Why |
|---|---|---|---|
| 1 | **Domain** (Cloudflare Registrar or Namecheap) | ~$10/yr | Real address; also needed for email |
| 2 | **Resend** (add the domain, copy the DNS records it shows into the domain) | free to 3k emails/mo, then $20/mo | Sign-in codes reach every user, not just you |
| 3 | **Paddle live** (under the company: name, address, bank) | 5% + 50c per sale, no monthly | Takes payments, handles VAT and refunds |
| 4 | **Code signing**: Azure Trusted Signing | ~$10/mo | Removes "Windows protected your PC" |
| 5 | **Zernio** paid plan | $1–6 per connected social account/mo | Posting for more than 2 accounts |
| 6 | **Supabase Pro** | $25/mo | Backups, no pausing, more storage |
| 7 | **Vercel Pro** | $20/mo | Commercial use of the site |
| 8 | **Anthropic API** (console.anthropic.com, add $20 credit) | pay per use, ~8c per video | Smarter AI edits |
| 9 | **Higgsfield API** | pay per use, ~$0.50–1.50 per AI intro | Pro and Studio AI intros |
| 10 | Sentry + Upstash | free plans | Error alerts, abuse limits |
| 11 | Lawyer check of Terms + Privacy | one-off | Selling to the public |
| 12 | Google sign-in (optional, Google Cloud, free) | free | "Continue with Google" button |
