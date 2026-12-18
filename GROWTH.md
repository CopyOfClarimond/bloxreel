# Growth spec: sign-up, activation, paywall, retention

Draft 2026-12-11. Goes with [BACKEND.md](BACKEND.md) and [TOOL-SPEC.md](TOOL-SPEC.md).
Honest note: most conversion numbers online come from vendors selling the tool they describe. Below, **strong** = vendor-neutral or large data, **weak** = vendor claims. Every "weak" item is something we measure ourselves (section 7), not something we trust.

---

## 0. The funnel and where it leaks

```
Visit → Sign up → Install app → Link app → Connect game → Free video ready → Pay → Week 2 batch → Month 2 renew
                   ^ biggest leak          ^ long wait        ^ paywall       ^ forgets the batch
```

Our product has two steps most SaaS don't: **a desktop install** and **Studio must be open**. Those two are where people drop, so most of the ideas below target them.

---

## 1. Sign-up

| Choice | Do | Why |
|---|---|---|
| Google button | **First and biggest**, plus **Google One Tap** on landing + signup | Strong: Google case studies (Reddit +50% then +90% with One Tap, Pinterest +47%). Heap study of 79 SaaS forms: one-click OAuth was the biggest single factor (+8 pts). |
| Email | **6-digit code**, not a magic link. The same email also carries a backup link. | Magic links break when the email is opened on another device (phone mail → PC app), and company mail scanners "click" the link first and burn it. One usability test found magic-link sign-ins slow and error-prone. A code works on any device. |
| Code input | One field, `autocomplete="one-time-code"`, paste works, auto-submits at 6 digits, "Resend in 30 s", shake on wrong code | Fewer taps. Matches the craft skill. |
| Fields | Email only. No name, no company, no "how did you hear" at sign-up | Each extra field costs completions. Ask later, inside the product. |
| 18+ | At checkout, not at sign-up (already decided) | Keeps sign-up one step. |

Backend effect: Supabase email OTP (`signInWithOtp` + `verifyOtp`, template shows `{{ .Token }}` and the link) and `signInWithIdToken` for One Tap. See BACKEND.md §4.

---

## 2. Install + link the desktop app (biggest leak)

0. **Why a PC at all:** the videos are made by playing their game inside **Roblox Studio**, which only runs on a computer. So a small app on their PC does the recording. Everything else (approving, scheduling, stats, billing) works on the phone/web.
   **"Head to your PC" screen** (shown on phones and tablets right after sign-up, and whenever they open the dashboard on mobile before linking a PC):
   - Title: "Your videos are made on your PC". One line: "We play your game in Roblox Studio and record it, so it runs where Studio runs."
   - 3 icon steps: Download the app → Open your game in Studio → Get your free video.
   - Primary button: **"Email me the link"** (one tap, uses their account email, shows "Sent ✓"). Secondary: "Copy link".
   - Small note: "Windows 10/11. Mac coming soon." (until the Mac decision is made).
   - On a PC without the app linked: the same screen with **Download for Windows** as the primary button instead.
1. **Detect the device.** Signed up on a **phone** (likely, since the traffic comes from TikTok/Shorts):
   - Show "Finish on your PC", with a **Send me the download link** button that emails it.
   - That email is also the first reminder.
2. **On PC:** a big **Download for Windows** button starts the download right away. The page then switches to a 3-step picture guide: open → (if SmartScreen shows) **More info → Run anyway** screenshot → app opens.
3. **Signed installer**, Azure Trusted Signing (~$10/mo). Strong (Microsoft docs): EV certs no longer skip SmartScreen. Every file builds reputation over time, so keep one cert and sign every release. New apps still show a warning for a while, which is why the screenshot helper is needed.
4. **Small and fast:** Tauri installer ~10 MB, no admin prompt (per-user install), opens straight to the link screen.
5. **Link with one click:** the app opens the browser, which is already signed in → **Approve** → done. No typing.
6. **Find Studio automatically.** If Studio is closed: "Open Roblox Studio with your game" plus a live check that goes green on its own when it's open. No "retry" button hunting.
7. **Nudges:** if not linked after **1 h** and **24 h**, email "Your free video is one step away" with the download button.

---

## 3. First video (the "aha")

- **Make waiting feel like progress:** show each step live (exploring the map → recording clip 3/6 → adding captions), with a real thumbnail as soon as the first clip exists. Waiting with visible work feels shorter.
- **Ask for nothing during the wait.** Optional: "While you wait: connect TikTok" (sets up the paywall step).
- **The reveal** (Peak-End): full-screen 9:16 player in the app and on the web, autoplay with sound, confetti once, their game name in the caption. This is the moment to make great.
- **Right under the video:** "Post this to TikTok, YouTube and Reels" (primary CTA) → paywall. Secondary: "Make another" → paywall.

---

## 4. Paywall

What we have (free video, watermarked preview, pay to post/export) is a **sample-then-pay** model, close to "paywall right after the aha moment". That's the most common advice (weak on its own, but every source agrees). No-card trials convert about **8%** median (strong-ish: Kyle Poyar, 200 B2B products). Card-up-front converts ~30% of trials but gets far fewer sign-ups. Keep **no card** — our draw is the free video.

Make the paywall stronger:
- **It's their video:** the paywall shows *their* video playing, not a generic plan table. Headline: "Post this and 29 more this month." (Ownership: people value what's already theirs.)
- **Show the next 30 days:** a calendar of 30 scheduled posts for *their* game across 3 platforms. It makes the plan concrete.
- **Free + three plans (2026-12-16), Pro marked "Recommended"**, with the price per video under each ("≈ $0.97 per video"). One clashing CTA colour (craft rule).
- **Monthly by default**, annual one tap away, framed as "**2 months free**" rather than "save 17%" (weak: concrete framing beats percent; monthly default gives the most total sign-ups).
- **Trust line under the button:** "Cancel anytime in 2 clicks · Posts only what you approve".
- **Didn't pay?** Emails at **1 h** ("Your video is ready to post"), **24 h** (thumbnail + "30 more like this"), **day 5** ("Your free video is deleted in 2 days"). The deletion is real (it saves storage), so the urgency is honest. Stop once they pay.
- **No fake timers, no fake discounts** (craft rule + legal).

**Build it as a 10/10 paywall** (owner's paywall ladder). Each step adds to the one before:

| Score | Layer | On our paywall |
|---|---|---|
| 0 | Features + price + small button | never ship this |
| 2 | **Outcomes**, not features | "Players on autopilot. Your game on TikTok, Shorts and Reels every day." |
| 4 | **Price anchor** against familiar things | "≈ $0.97 per video · a freelance editor charges $30+ per short" |
| 6 | **Social proof** | Real results only (views from our M0 sample videos, then real users). Never invented. Hide the block until it's real |
| 8 | **Objections answered** | "Is it worth it?" → their own video + 30-day calendar. "Refund?" → our refund policy in one line. "What if I forget to cancel?" → "We email you 3 days before every renewal" (Blinkist: +23% when they promised a reminder) |
| 10 | **Fitts's law** | One huge CTA in the accent colour, repeated after every section, buttons say what happens ("Start posting daily") |

**Pricing page** (owner's video): key features only, the rest in a compare table below; big readable prices; no "cheap" badge, Pro is the obvious "Most popular"; clear monthly/yearly toggle showing "2 months free"; reassurance row by the buttons (secure checkout by Paddle · cancel anytime · refund policy).
Backend effect: a `renewal_reminder` lifecycle email 3 days before each renewal (BACKEND §9 lifecycle).

---

## 5. Keeping them (retention)

**The main churn risk is product-specific:** the queue runs dry because they forgot to open Studio and click "Make videos" → no posts → no views → "this doesn't work" → cancel.

| Fix | Detail |
|---|---|
| **Runway alerts** | "3 days of posts left" email + desktop tray notification + dashboard banner. At 0: "Your game stopped posting today." |
| **Scheduled batches** | Setting: "Make videos every Sunday 6 pm if Studio is open". The app starts with Windows in the tray (opt-in on first run). |
| **Bigger batches** | Default batch = 2 weeks of posts, so it's needed less often. |
| **Weekly results email** | Views gained this week across all 3 platforms, best video, and what the next batch will try. Makes the value visible every week. |
| **Views counter on the dashboard** | Total views since joining is the first thing on the screen. |
| **Use-it reminder** | Plan videos expire monthly (decided 2026-12-11). 7 days before the month ends with videos unused: "You have 12 videos left this month: make a batch". Turns expiry into a nudge instead of a reason to cancel. |
| **Usage warnings** | At 80% used: "6 videos left this month: buy a pack or upgrade". Never a silent stop (already in spec). |

**Cancel flow** (legal + saves):
- Cancel is reachable in Billing in 2 clicks. Required in spirit by ROSCA and state laws (California, Virginia from 2026, Louisiana from 2027). The federal "click to cancel" rule was struck down, but states still enforce.
- One page: a single question "Why?" (5 options) → matching offer **on the same page as a clear "Cancel anyway" button**:
  - "Too busy / not using it" → **Pause 1–3 months** (pauses tend to keep more people than discounts; weak, vendor data).
  - "Too expensive" → switch to the next smaller plan.
  - "Not getting views" → "Let us try a new style: next batch is 50% experiments".
- After cancel: game profile + lessons kept 90 days. "Come back anytime, everything's saved." Win-back email at day 30.

**Failed payments** (Paddle's built-in payment recovery: retries + emails, verify what's included). **Keep posting during the 7-day grace period** so their channel doesn't go quiet while the card is fixed.

**Annual upsell:** not at sign-up. Offer it in month 2–3 to active users ("2 months free if you switch to yearly").

---

## 6. Growth loops

- **End card on the free video** (already planned): "Made with BloxReel". Free videos that do get posted later carry it. Track clicks via a `/r/{code}` link.
- **Referral:** "Give 5 videos, get 5 videos". Both sides get pack credits after the friend's first payment. Roblox devs live in Discord, so this fits. Costs only credits.
- **Open question:** let free users *post* their one video **with** the end card? That's more reach and they see real views (a stronger aha), but it gives away the value. Test after launch, not at launch.

---

## 7. Measure it (without this, none of the above can be tuned)

- **PostHog** (free tier): funnel events + feature flags for A/B tests. Cookieless mode, so no consent banner (matches the privacy page).
- Events and the 3 dashboards (Acquisition, Activation, Retention): see [BACKEND.md](BACKEND.md) §13. Kept small on purpose.
- **First tests:** (1) code vs magic link if the code isn't clearly fine, (2) paywall headline, (3) annual framing, (4) free-video posting with end card.
- Watch per step. Target <15% drop on any single step. Fix the worst step first.

---

## Sources
- Sign-up: [Google Sign-In case studies](https://developers.google.com/identity/sign-in/case-studies) · [Zapier on Google One Tap](https://zapier.com/blog/google-one-tap-inline/) · [Magic links usability study](https://www.productagency.com.au/insights/dont-use-magic-links-for-sign-in) · [OTP vs magic link (vendor)](https://mojoauth.com/blog/login-success-rates-passkeys-otp-magic-links-passwords)
- Trials and paywall: [Trial conversion benchmarks](https://userpilot.com/blog/saas-average-conversion-rate/) · [Free trial conversion 2026](https://www.theuserflow.co/blog/free-trial-conversion-rate) · [ChartMogul conversion report](https://chartmogul.com/reports/saas-conversion-report/) · [Paywall timing (Superwall)](https://superwall.com/blog/the-paywall-growth-lever-framework-how-to-build-smarter-experiments-faster) · [Paywall placement](https://yukaichou.com/gamification-analysis/paywall-placement-timing-strategies/)
- Pricing page: [Pricing page benchmarks 2026](https://visionary-marketing.co.uk/blog/pricing-page-conversion-statistics-2026) · [Price tier anchoring (ProfitWell)](https://paddle.com/studios/shows/profitwell-report/price-tier-anchoring)
- Credits: [Creative tools pricing teardown](https://www.chargebee.com/resources/pricing-labs/creative-tools-teardown/) · [Captions credit rollover](https://captions.ai/help/docs/ai-usage) · [AI credits (Metronome)](https://metronome.com/blog/the-rise-of-ai-credits-why-cost-plus-credit-models-work-until-they-dont)
- Cancel and churn: [Click-to-cancel status (Jones Day)](https://www.jonesday.com/en/insights/2026/05/ftc-revives-clicktocancel-rule-new-risks-for-subscription-businesses) · [Pause vs discount (Churnkey)](https://churnkey.co/growth/library/pause-offer-at-cancellation) · [Pause caveat (Prosperstack)](https://prosperstack.com/blog/stripe-pause-subscription//) · [Stripe Smart Retries](https://docs.stripe.com/billing/revenue-recovery/smart-retries)
- Desktop install: [SmartScreen reputation (Microsoft)](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation) · [Code signing options (Microsoft)](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)
- Growth loops: [Kapwing watermarks](https://www.kapwing.com/blog/viral-how-we-used-watermarks-to-grow-a-startup/) · [Embedded virality](https://plghandbook.pages.dev/embedded-virality)
