# The "talk" style: somebody tells you about the game

Asked for by berko on 2026-12-23 with four reels as the example. We copy how they are built, never their footage, words, voices or art.

## What we measured
| Reel | Likes (2026-12-23) | Length | Words a minute | Cuts | Look in our code |
|---|---|---|---|---|---|
| Df8F4achv3f (devhaik) | 57,644 | 28.7 s | 210 | 12 | `punch` |
| DUEY5iXEpBW (notcupsie) | 96,655 | 28.3 s | 223 | one every 1-1.5 s | `reveal` |
| DgJYLU3B5qs (game_changeroff) | 3,054 | 32.7 s | 297 | 18 | `comic` |
| Dgg8NrQMTv2 (fartotheweststudios) | 96,871 | 36.1 s | no speech | 4 | not in the product: a phone filming a monitor |

All are 1080x1920 and about -14 LUFS.

## Why they work (our reading of the videos, not something the makers said)
1. The first second shows the thing itself (the reward, the secret), not a logo or a hello.
2. One picture per thing said. The cut lands on the word, so nobody has to work out what is meant.
3. Said to one person: "you", "let me explain". It sounds like a tip from a friend, not an ad.
4. The game is explained in one plain sentence before anything special is claimed.
5. Then a list that gets better, with the best thing last.
6. The game's name is kept back (`reveal`, `comic`), so the viewer stays to learn it.
7. The ask comes with a reason ("save this so you don't forget"), after the value.
8. No dead air: fast speech, no pauses, a new picture before the last one gets old.
9. Numbers are exact and visible in the game (1 in 10,000), so they are believed.
10. The phone-and-monitor reel looks like something that really happened: long build-up, one short line of text, no edit.

These studios also post a lot: Far to the West puts up close variations almost daily, and most get 500 to 1,000 views. One winner is found by volume.

We found nothing public about how these four people work or which voice they use. General guides: bloxclips.com, rateblox.com, metaclip.app, contentrewards.com, ugcpocket.com.

## How the product makes one
1. `packages/brain/src/talk.ts` writes the beats: one spoken line = one shot, each with proof from the footage.
2. `packages/voice` records the whole talk in one take, shortens the pauses and times every word.
3. `fitTalk` (`packages/editor/src/talk.ts`) sets each shot's length from the real voice.
4. `planTalk` draws the look: `punch` ends on the flat PLAY NOW card, `reveal` uncovers the name while talking, `comic` ends on the name card.

## Voice
ElevenLabs is the usual tool for this kind of video. Its Starter plan (about $6 a month, 30,000 credits, commercial use) would cost about $0.12 per talk; the key belongs on the server. Until berko buys it, the voice is designed with Qwen3-TTS on our own computer.
