# Content engine: natural play, viral moments, formats, hooks

v1, 2026-12-11. How each video gets made so it actually gets views. Goes with [TOOL-SPEC.md](TOOL-SPEC.md) and [BACKEND.md](BACKEND.md).
Everything here (hook library, format recipes, scoring prompts) lives **server-side only** and is never shipped in the desktop app.

---

## 1. The pipeline for one batch

```
Game profile + lessons ─> Claude picks formats + hooks (80% proven / 20% experiments)
        │
        ▼
Director plays the game naturally in Studio (Play mode) ─> records 3–5× more footage than needed
        │                                                  + logs game events with timestamps
        ▼
Moment finder: events + audio peaks + motion ─> candidate moments ─> Claude vision scores the top ones
        │
        ▼
Recipe: format + hook + chosen moments ─> ffmpeg edit (rules in §6)
        │
        ▼
Quality gate: Claude checks a contact sheet of the finished video ─> pass, or re-edit once
```

### 1.1 Weekly batch: film once, cut N videos (decided 2026-12-19)
One batch = one week of posts (default N = 7, 1 post a day). Before this, each video recorded its own 150 s session and wrote its story alone.

1. **Scan only when needed.** Reuse the game profile (scan cache 14 days). Re-scan early only if the game was updated.
2. **Plan the week first.** Built (light). Before filming, each video of the group gets its own highlight star (`pickStars`: never the same star twice in a group), filmed inside that video's slice of the session; its protected spans go to that video. No extra AI call: the Director and Haiku steering fill the rest.
3. **One recording session.** Built. One Play session per group of up to 7 videos, about 45 s of play per video (max 7 min). Steering is Haiku, one call every 4 s like now. Each video is billed for its own slice of the session, so the per-video step and $ caps still hold.
4. **One moment pool.** The moment finder runs once over the whole session. Shared frame cache: dropped. Frames are only ~$0.01 of a story; the cost is the written answer (output tokens), which no cache can share. Sending the whole pool to every story would cost more, not less.
5. **N stories from the pool.** Built. Moments are split so no moment is in two videos. Premises never repeat: each recipe sees the previous videos' hooks (`recentPremises`).
6. **Edit, render, queue.** Built. N ffmpeg edits on the user's PC (no AI cost), one after another, right after the session.

Rules that stay: the quota is reserved for all N at the start and failed videos are refunded; past the AI cap, stories are written without AI as now.
Target: about 12–18 min of background work per batch of 7 (about 2–2.5 min per video). AI stays about $0.07–0.08 per video: most of it is the story's written output. To cut it: fewer rewrites or shorter stories, not caching.

---

## 2. Natural play: the "Director"

The problem: an AI clicking around looks robotic (instant camera snaps, straight-line walking, staring at walls). Viewers swipe in under a second.

**The Director** is a fixed Luau script that we write, test and ship with the desktop app. During **Play mode only**, the app injects it into the play session (client side). Play-mode changes are thrown away when play stops, and the place is **never saved or edited**.
- Claude **never writes code** that runs in Studio. Claude only sends the Director *commands*: `goTo(spot)`, `orbit(target, secs)`, `reveal(area)`, `follow()`, `interact(prompt)`, `wait(secs)`.
- The desktop checks the Director script's hash before injecting. It's the only allowed `execute_luau` use (BACKEND §11.5 rule updated).

**How it moves like a real player:**
- Walks with pathfinding plus small random curves, eases into stops, sometimes jumps, briefly looks around at new areas.
- Camera on **damped springs**: position follows, rotation smooths; no snaps; slow orbits on reveals.
- Shot types the Director knows: over-the-shoulder follow, low "hero" angle, slow orbit, top-down reveal, dolly-in on a reward, side tracking shot.
- Pacing: holds a shot 1.5–3 s, then changes angle or action (feeds the ≤3 s change rule).
- Plays the actual loop from the game profile (collect → upgrade → rebirth, fight → loot, etc.), so the footage shows real progress.
- Records at 60 fps, 1080×1920 framing (vertical-safe camera), HUD visible.

**Studio-side test, every Director release:** record 3 reference games, a human checks "does this look like a person playing?" before shipping.

---

## 3. Finding viral moments

Research consensus: no single signal works. Audio is the cheap first signal; on-screen/game events cut false alarms; a scorer ranks candidates.

**Signals (cheap, all automatic):**

| Signal | Source | Example moment |
|---|---|---|
| Number jumps | Director watches leaderstats / currency / level values | Coins 1.2K → 450K, level 99 → 100 |
| Rarity / reward popups | Director watches new GUI text with words like Legendary, Mythic, Secret, Rare, 1 in | "SECRET PET 1/1,000,000" |
| Big effects | Particle bursts, screen shakes, explosions | Boss dies, egg hatches |
| Sound peaks | ffmpeg loudness per 0.5 s window | Win jingle, explosion |
| Motion / scene change | ffmpeg scene score | Teleport, new world |
| Near-miss / fail | Health near 0 then recovered; character death | Clutch survive, funny fail |
| Before/after pairs | Same spot/stat early vs late | Level 1 vs level 100 |

**Scoring:** candidate windows (2–6 s each) get a quick heuristic score. The top ~12 per video go to Claude vision as 3 frames + the event log, rated 1–10 on:
1. **Instant read:** understood in under 1 s with no sound.
2. **Payoff size:** how big is the win/number/rarity.
3. **Surprise:** unexpected, rare, funny, or "wait what".
4. **Visual punch:** colour, motion, effects, clear subject.
5. **Hook fit:** which hook types this moment supports.

Learning loop: each game's real post stats re-weight the signals ("hatch moments beat boss moments 3:1 for this game").

---

## 4. Formats (shot recipes)

Each format = hook templates + first shot + beat sheet + the moments it needs. Default length 15–30 s (completion matters most). Every format names the game on screen.

| Format | First 1 s | Beats | Needs |
|---|---|---|---|
| **Payoff first** | The biggest reward/number on screen | Rewind "how I got this" in fast cuts → back to the payoff | 1 big reward + progress clips |
| **Number go up** | Small number with a ticking odometer | Speed-ramped progress, counter rolls up, final big number | Currency/level jumps |
| **POV** | Text "POV: you just pulled a 1 in a million pet" over the moment | Reaction-style zoom, celebrate | Rarity popup |
| **Noob → pro** | Split screen: level 1 vs level 100 | Quick cuts of the climb | Before/after pair |
| **Rate / tier list** | "Rating every pet in [game]" + first item | 4–6 items, score stickers, last one = best | Several items/upgrades |
| **Can I…?** | "Can I beat [game] in 60 s?" + visible timer | Fast run, tension near the end | A full loop run |
| **Hidden secret** | "Nobody knows this spot in [game]" | Walk to it, reveal | Secret area/Easter egg from the profile |
| **This vs that** | Two items side by side, "Which is better?" | Test both, show result | Two comparable items |
| **Clutch / fail** | The moment right before it goes wrong | Near-miss → win (or funny fail) | Near-miss event |
| **Underrated game** | Best visual moment + "This game has 200 players and it's insane" (real number only) | 3–4 best moments | Wide variety |
| **Wait for it (loop)** | Setup with "wait for it" | Payoff at the end, last frame matches the first | Any big payoff |

The 20% experiment slot tries new formats or remixes; winners get promoted to the proven pool per game.

---

## 5. Hook library

Built from public research, adapted to Roblox, stored server-side (`hooks` table: id, structure, template, needs, platform fit, win stats). Starts with ~60 templates; the learning loop tracks each hook's results per game and per genre.

**Structures to include** (shares from FluxNote's 2026 sample of 500 videos with 1M+ views; the ranking is the vendor's own, not independently confirmed):

| Structure | Share | Roblox version |
|---|---|---|
| Specific number claim | 14% | "I got 1,000,000 coins in 4 minutes" |
| POV | 11% | "POV: you hatch a secret pet on your first try" |
| Contradiction | 10% | "Stop rebirthing early in [game]" |
| Curiosity + named thing | 9% | "This [game] pet is quietly broken" |
| Authority + data | 8% | "100 hours in [game] taught me this" |
| List | 7% | "3 things nobody tells you in [game]" |
| Sudden visual change (no line) | 7% | Hard cut to an explosion / reveal at 0.0 s |
| Confession | 6% | "I wasted 3 days doing this wrong" |
| Question **+ claim** | 5% | "Why is nobody talking about this game? It's free." (bare questions do worse) |
| Negative framing | 4% | "Most players play [game] wrong" |
| Demo first, text at 2 s | 3% | Silent payoff, caption appears at 2 s |

Also from Socialync (claims retention testing, no numbers published) and vidIQ: **identity call** ("If you love simulator games, watch this"), **open loop** ("Wait till you see what's behind this door"), **results first**, **"Today years old"**, **"I tried this so you don't have to"**, **X vs Y**.
Avoid (FluxNote): long setups over 4 s, generic "you won't believe this", music-only openings, storytime openings.

**Rules for every hook:** payoff visible in frame 1; on-screen hook text 5–8 words; the viewer decides in about 1 s (vidIQ); numbers must be **real** (from the event log), never invented.

---

## 6. Edit rules (ffmpeg recipe)

- Payoff or motion in the first frame. No logos, no intros.
- Captions: 2–3 words at a time, big bold font, centre-safe (avoid each platform's UI zones).
- Something changes at least every 3 s (cut, zoom, angle, caption pop, counter roll).
- Speed ramps on grinding parts; real-time on payoffs; small zoom-punch + SFX on each pop.
- Number overlays roll like an odometer.
- Music by vibe/energy from our licensed pack; game audio kept for hits/rewards (the top #robloxgames TikToks in one sample all used original audio).
- Ending loops back to the opening frame when the format allows (rewatches).
- Game name on screen at least twice, plus in the caption with the game link.

---

## 7. Engagement triggers (safe versions)

Platforms punish manipulation: YouTube bans engagement that exists only to farm likes/comments (fake engagement policy), and TikTok/Instagram reportedly demote "like if…" bait. So the bait is built into the **content**, not begged for:
- **Opinion questions** that people want to answer: "Which would you pick, 1 or 2?", "Rate this pull 1–10."
- **Debate starters:** tier lists with one spicy placement; "This vs that".
- **Spot-it:** "There's a secret in this clip, did you see it?" (there really is one).
- **Open loops** resolved at the end, and **loops** that restart seamlessly.
- **Play CTA** on the last frame: "Play [game], link in bio/description."
- Never: "like/comment/follow for…", fake giveaways, fake numbers, misleading thumbnails.

---

## 8. Quality gate

Before upload, Claude checks a contact sheet (1 frame per second) + the caption text:
- Hook readable in frame 1? Payoff visible early? Change every ≤3 s? Game name shown? No UI glitches, frozen frames, black frames, Studio toolbars?
- Fail → one automatic re-edit with the same footage (no extra credit). Second fail → the video is dropped and its credit refunded.

---

## Sources
- [FluxNote: hook patterns from 500 viral videos](https://fluxnote.io/blog/short-form-hook-library-500-viral-videos) · [FluxNote 52 hooks](https://fluxnote.io/viral-hook-library) · [vidIQ: 18 Shorts hooks](https://vidiq.com/blog/post/viral-video-hooks-youtube-shorts/) · [Socialync hook library](https://www.socialync.io/viral-hooks-library)
- Roblox formats: [Ghostshorts Roblox content guide](https://ghostshorts.com/blog/how-to-make-roblox-content-videos-tiktok-youtube-shorts-2026) · [BloxClips: promote on TikTok](https://www.bloxclips.com/articles/how-to-promote-a-roblox-game-on-tiktok) · [MetaClip Roblox guide](https://metaclip.app/guides/promote-roblox-game-on-tiktok)
- Indie game shorts: [400 → 20,000 wishlists with one TikTok](https://www.gamedeveloper.com/game-platforms/from-400-to-20-000-wishlists-with-1-video-how-tiktok-can-make-your-game-go-viral) · [Indie Game Joe format](https://80.lv/articles/the-secrets-to-viral-success-in-game-marketing-according-to-indie-game-joe)
- Highlight detection: [Gameplay highlights generation (arXiv)](https://arxiv.org/abs/2505.07721) · [Why highlight detection is hard](https://dev.to/jacobpark/how-gaming-highlight-detection-actually-works-and-why-its-harder-than-it-looks-3med) · [Eklipse gameplay intelligence](https://blog.eklipse.gg/streaming-tips/how-gameplay-intelligence-works-2.html)
- Engagement rules: [YouTube fake engagement policy](https://support.google.com/youtube/answer/3399767) · [YouTube spam policy](https://support.google.com/youtube/answer/2801973)
- Camera smoothing: [Roblox DevForum: smooth camera with springs](https://devforum.roblox.com/t/smooth-camera-lerp-and-springs/1064186)
