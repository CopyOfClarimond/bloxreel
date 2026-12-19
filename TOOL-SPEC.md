# Tool spec

What the product does and how it's organized. Decisions from 2026-12-06.

## Core loop
1. **Connect game** → Claude explores it in Studio once and writes a **game profile**.
2. **Make videos** (batch session) → records, edits, uploads a week's worth.
3. **Queue** → user approves / edits caption / deletes (or autopilot posts).
4. **Post** on schedule from the cloud (TikTok, YouTube Shorts, Reels).
5. **Learn** → stats come back, Claude studies winners and losers, updates the profile.
6. Next batch uses what it learned. Repeat.

## Game profile
- Auto-written on first connect: core loop, best spots, features, "wow" moments, progression beats.
- User can edit it and add hints ("show the boss fight", "never show the lobby").
- **Lessons** section, written by the learning loop (see below).
- Every video recipe is built from the profile.

## Video types (launch)
| Type | Plans | What it is |
|---|---|---|
| Gameplay highlight | All | Fast cuts of the core loop + hook caption. Main format |
| Satisfying / progression | All | Number-go-up: upgrades, rebirths, big rewards |
| AI cinematic hook | Pro, Studio | 3 s Higgsfield clip made from a still of the user's own game, joined on the server, then real gameplay. 3 videos a month on Pro, 6 on Studio, at most 1 in 10 videos; the rest are normal |
| Intro template | Starter, Pro, Studio | 1.4 s title with the game's name and a hit sound, ffmpeg only. Per game, off by default |
- "Update showcase" was left out of launch; it's the first post-launch type.
- All: 9:16, 15–45 s, hook in the first 2 s, big bold captions, licensed music + SFX, **no voiceover**.
- Edit rules (from a creator whose videos are all edited by Claude Code):
  - **Hook library:** a server-side doc of proven hooks (text + first-shot pattern). Claude picks per video and compares with this game's winners (learning loop).
  - **Captions 2–3 words on screen at a time.**
  - **Something changes at least every 3 s:** a hard cut, zoom, caption pop or new angle.
  - **Music library tagged by vibe/energy.** Claude picks by video type. Free licensed tracks only, never trending/copyrighted sounds.

## Recording
- **Batch session**: the user clicks "Make videos" with Studio open; the app records the batch in one go. Posting is spread out from the cloud.
- **Film once, cut many**: one batch = one recording session that feeds all N videos of the week (default 7). Plan all stories first, record one merged shot list, write every story from one cached moment pool. Rules: [FORMATS.md §1.1](FORMATS.md).
- The progress screen shows each clip being made and can be cancelled; failed clips refund their credit.
- Studio MCP is allowlisted (read, play/stop, camera/character, capture). It never saves or edits the place.
- Natural play, viral-moment finding, formats and hooks: see [FORMATS.md](FORMATS.md). The "Director" script runs only inside Play mode and is our own fixed code.

## Posting
- Default: **approve each video** in the queue.
- Setting per game: **autopilot** (posts on schedule with no approval).
- Claude writes a title, caption and hashtags **per platform** (TikTok casual, YouTube searchable, Reels short) plus the game link. Editable in the queue.
- Posting times: smart default per platform, editable per game. Default 1 post/day.

## Learning loop (analytics → study → adapt)
**Collect**
- Pull stats per post at 24 h, 72 h and 7 d:
  - YouTube Analytics: views, avg view duration, retention curve, likes, subs gained.
  - TikTok: views, likes, comments, shares.
  - Instagram Insights: plays, reach, likes, saves, shares.
- Store each video's **recipe** next to its stats: type, hook text, first-shot content, length, music, captions, cut pace, post time, platform.

**Study** (weekly job per game, plus after each batch's 72 h mark)
- Rank videos by a normalized score (views vs. the channel's own median + retention/engagement).
- Claude compares the top and bottom videos: what did winners share? Where did losers drop off (retention dip at second X)?
- Writes short, concrete **lessons** into the game profile, e.g. "hooks showing the reward first beat hooks showing the lobby (3.1x views)". Each lesson keeps its evidence (which videos) and confidence.
- Old lessons that stop holding get retired.

**Adapt**
- The next batch's recipes follow the lessons.
- **About 20% of each batch stays experimental** (new hooks, lengths, types) so it keeps finding new winners instead of repeating one formula.
- Optional later: cross-game lessons from anonymized, aggregated stats only (opt-out in settings, listed in the Privacy Policy).

**Show**
- Per game: a "What's working" panel with the current lessons, winners vs. losers side by side, and what the next batch will try.

Note: analytics need extra read scopes (YouTube Analytics, TikTok video list, IG insights). Include them in the platform app reviews.

## Dashboard (per game)
- Sidebar: games list + "Add game".
- Game tabs: **Queue** · **Scheduled** · **Posted** (stats) · **What's working** · **Profile** · **Settings** (autopilot, socials used, posting times).
- Account: **Socials** (connect/revoke), **Billing** (plan, videos left, portal).
- Desktop app: sign-in, Studio status, "Make videos" button, batch progress. Everything else lives on the web.

## Branding on videos
- Small "made with ___" end card on the **free videos only**. Paid videos stay clean.

## Onboarding (no card until value is shown)
1. Sign up (no card).
2. Install the desktop app, connect a game.
3. Generate **1 complete video** for free. They can watch it in the app (watermarked preview) but can't download or post it.
4. Show the finished result (the "wow" moment; make it feel great).
5. User wants to export/post it or make another → paywall.
6. Subscribe → full experience unlocked.

## Plans and limits

| | Free | Starter | Pro | Studio |
|---|---|---|---|---|
| Price per month / year | $0 | $29 / $290 | $49 / $490 | $99 / $990 |
| Videos, shared by all games | 3 in total | 30 a month | 60 a month | 120 a month |
| Games | 1 | 2 | 3 | unlimited |
| Posting | download only, watermark | 1 set: TikTok, YouTube, Instagram | 1 set | 2 sets (6 accounts), each game picks one |
| AI intros a month | 0 | 0 (intro template) | 3 | 6 |
| AI budget a month (in code) | $2 | $3 | $8 | $16 |

- After a downgrade the games added first keep filming. The others stay visible with a message and an upgrade link. A game on set 2 without Studio does not post until it is moved to set 1.
- Free videos: one claim per person, PC and game, 3 claims per network a day; that claim gives all 3 videos.
- Default frequency: **1 post/day per game**. Changeable per game in **Settings → Posting** (e.g. 3/week up to 3/day).
- One video is cross-posted to all connected platforms (captions per platform) and counts as **1 video**. 30 videos a month = 1 a day.
- **Video credit packs**: buy extra videos separately from the plan (e.g. 3 games at 1 post a day need about 90 a month on Pro's 60). One-time Paddle payments; plan videos are used first, then credits. Credits don't expire while subscribed. Pack sizes/prices set after the M0 cost test.
- Out of videos: the dashboard shows "X days of posts left" and offers a credit pack or an upgrade, never a silent stop.

## Music and language
- Music: free tracks only, from sources that allow commercial use with no attribution (e.g. Pixabay Music, YouTube Audio Library 'no attribution' tracks). We curate a pack once; Claude picks by energy. No paid license, no trending/copyrighted sounds. Risk: free tracks sometimes get Content ID claims; drop any track that gets claimed.
- Captions: English at launch. `language` field in the data model now so more languages are cheap later.

## Notifications
- Email (Resend) + in-app bell. Events: batch ready, approval waiting, post failed / social disconnected, weekly "what's working", billing.

## Code layout (one monorepo, TypeScript)
```
apps/web        Next.js site, dashboard, API routes, AI proxy
apps/desktop    Tauri app (TS UI, thin Rust shell), MCP client, ffmpeg runner
packages/shared types, plan limits, video recipe schema, prompt specs
jobs/           Trigger.dev: posting, token refresh, stats pull, learning study
supabase/       SQL migrations + RLS policies
```
- Plan limits and the recipe schema are defined once in `packages/shared`.
- Prompts live server-side only (`apps/web` / `jobs`), never shipped in the desktop app.
- TypeScript strict. Small files, one job each. Comments only for the why.
