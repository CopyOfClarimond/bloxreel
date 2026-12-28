# The remake pool

The videos we remake. The cards are in `packages/brain/src/prompts/pool.ts`. We take only the form and common opening words, never a script, voice, footage or name.

Numbers were read on 2026-12-28. TikTok shows views. Instagram shows only likes without a login. "x" = the video against that channel's middle (median) video. Small sample: a number shows that a video won, not why.

| Card | Channel | Link | Views or likes, x | What we changed |
|---|---|---|---|---|
| catch | notcupsie (Instagram) | https://www.instagram.com/reel/DUWac4WD74j/ | 371,485 likes, 42x | "With your friends" only for multiplayer; also "at night" or "if you hate losing" |
| backwards | notcupsie (Instagram) | https://www.instagram.com/reel/DUOsMXzEsI6/ | likes hidden | Only when the game really rewards the bad thing |
| role | game_changeroff (Instagram) | https://www.instagram.com/reel/DgJYLU3B5qs/ | 3,770 likes, 52x | "And your friends" only for multiplayer |
| trapped | game_changeroff (Instagram) | https://www.instagram.com/reel/DhRSqaGv2d7/ | 2,500 likes, 34x | Says "you", not "I"; every step must be on the recording |
| fan | notcupsie (Instagram) | https://www.instagram.com/reel/DUEY5iXEpBW/ | 96,619 likes, 11x | No famous hero names; only for games with many effects |
| get-this | devhaik (Instagram) | https://www.instagram.com/reel/Df8F4achv3f/ | 57,825 likes, 24x (likes bought a gift) | No gifts, no "comment to win"; only real odds or price |
| most | theindianbarbershop (TikTok) | https://www.tiktok.com/@theindianbarbershop/video/7703196262224383254 | 62,600 views, 1.7x | No ethnic joke, no photo of a real person |
| rage | notcupsie (Instagram) | https://www.instagram.com/reel/DUMHOAUD2iu/ | 5,907 likes, 0.7x | Only for hard or silly games; both reasons must be real |
| come-with-me | benefitstreetofficial (TikTok) | https://www.tiktok.com/@benefitstreetofficial/video/7582343067412352259 | 1,200,000 views, 19.3x | Our own words and jokes; needs something the player builds or grows |
| three | notcupsie (Instagram) | https://www.instagram.com/reel/DT08MZyjLRf/ | 22,096 likes, 2.5x | Three things in one game, not three games |
| in-this-town | trend (YouTube Shorts, several channels) | https://www.youtube.com/shorts/3eL4UWdLGd8 | 3,276,966 views, x not measured | Only the game's real rule, no invented family. Not yet proven for a real game |
| how-did-i | fartotheweststudios (TikTok) | https://www.tiktok.com/@fartotheweststudios/video/7713460908202183954 | 159,200 views, 247x | One take from the app; the game itself must show the bad mark |
| btw | fartotheweststudios (TikTok) | https://www.tiktok.com/@fartotheweststudios/video/7715314263190998280 | 14,500 views, 22.5x | "First" only when true; a rare result the app starts takes the odds version |
| shift | theindianbarbershop (TikTok) | https://www.tiktok.com/@theindianbarbershop/video/7701360174769933590 | 115,900 views, 3.2x | Only what the game itself shows |
| tour | benefitstreetofficial (TikTok) | https://www.tiktok.com/@benefitstreetofficial/video/7565281480952384790 | 306,200 views, 4.9x | No bragging sound; the worst corner comes last |
| how-is-this | bradford.roblox (TikTok) | https://www.tiktok.com/@bradford.roblox/video/7693217912429038881 | 100,500 views, 1.7x | The question version, no brand names; only if it looks unlike other games |

## How to add a card

1. Add it to `POOL` in `packages/brain/src/prompts/pool.ts`, strongest first. The id is small letters, digits and dashes, up to 40, and not used yet. `as` is `talk` or `clip`.
2. Add its row here, with the link and the numbers.
3. Run the tests in `packages/brain`. They check that the word rules accept the card's opening.
