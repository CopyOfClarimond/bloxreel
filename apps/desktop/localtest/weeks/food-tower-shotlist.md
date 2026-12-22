# Food Tower Tycoon, week 1: 7 stories, filmed once

Place 118753826285951. Everything happens in Play mode with the game's own Studio-only test switches and admin actions, so nothing is saved.
Numbers come from the game's config (Economy, Foods). No dishwashing, no helping friends, no Giant from the other game.

## Before the first take
- Play. Server: the player's look becomes the classic bacon-hair R15 (hair checked as loaded), dressed as the game's chef.
- Client: menus, chips and mouse hints off (ScreenGuis), except where a take needs a number on screen. Floating signs stay only when they are the point.
- Own camera for third-person takes; the cook views keep the game's first-person camera.
- Every take prints what happened and when, so the story writer gets measured facts instead of guesses.

## Stories (first 3, then 4)
| # | id | Story | Takes |
|---|---|---|---|
| 1 | golden-giant | A normal burger, a golden one (1 in 20), then the golden giant (1 in 1,000, pays x50). Staged, so never "lucky" | T1, T2, T3 |
| 2 | dragon-roll | One sushi roll from nori to plate: rice, shrimp, roll, 5 cuts, avocado skin | T4, T5 |
| 3 | one-burger | It starts with one $10 burger on one floor and ends as an 8-floor tower | T6, T7, T8 |
| 4 | pizza-oven | Dough, sauce, cheese, into the fire, 8 slices | T9, T10 |
| 5 | truck-order | The truck wants hand-made burgers before the clock runs out | T11, T12 |
| 6 | food-critic | The critic sits down. A great burger pays x4 | T13, T14 |
| 7 | mega-stack | Same two hands: the $10 burger next to the $9,300,000 Mega Stack | T15, T16 |

## Takes (one Play session, floors built between takes, cheapest state first)
| Take | Seconds | Picture |
|---|---|---|
| T6 | 25 | Fresh shop, bacon walks in; classic burger by hand, first person, all steps |
| T7 | 12 | First customer eats and pays |
| T1 | 8 | Normal burger lands on the counter |
| T2 | 10 | Golden burger: spotlight, close orbit |
| T3 | 15 | Golden giant: spotlight, low hero angle, bacon next to it for size, customer carries it |
| T13 | 12 | Critic walks in and sits, close on the face |
| T14 | 25 | Burger for the critic, perfect flip, he pays |
| T11 | 14 | Truck drives up, order card |
| T12 | 40 | Burgers by hand against the clock, truck leaves |
| T8 | 30 | Floors 2 to 8 snap onto the tower, one camera; last shot from the street up |
| T15 | 10 | Classic burger, final stack, same camera as T16 |
| T16 | 35 | Mega Stack by hand, every layer |
| T9 | 30 | Pepperoni pizza by hand up to the oven |
| T10 | 15 | Out of the oven, cut in 8, box closes |
| T4 | 25 | Dragon roll up to the rolled mat |
| T5 | 20 | 5 cuts, avocado on top, plate |

About 5.5 minutes of footage for 7 videos of 14 to 24 seconds: roughly twice what is needed.

## Look at every take before cutting
Bacon hair there, body whole, no Studio bars, no menu over the food, nothing frozen, subject inside the middle third (the phone picture is a 9:16 cut of a wide one). A bad take is filmed again in the same session.

## What the owner said about week 1 (2026-12-22)
- First cut: "why are all of the videos so zoomed in on the first person cooking thing", and "the videos are just boring". So first-person cooking is a wide (square) shot that shows hands, trays and food, and no text covers the food.
- Wide versions: "yeah these look better, especially these ones": One dragon roll. All by hand. / His shop has 1 floor / This pizza is a full shift / This burger costs $9,300,000.
- "the rest are meh, no need to recreate them but study from them": golden-giant, truck-order, food-critic.
- Sound: "there is background music and the game and the video both. keep one of them."
- Why the four worked: see the research below. No new stories until the owner has picked ideas.

## Rules for every later week
- One music only: our own track. The game's music is off while filming (`noGameMusic` in food-tower-takes.mjs), its sound effects stay on. It is this client's volume in Play only. Never use the game's sound picker or its SoundPick remote: that writes to the real game.
- After filming, check one quiet take for music before cutting. A recording that has the game's music in it needs `"gameMusic": true` in the week file: its sound is then left out, or replaced by `<take>.sounds.wav` (effects without music) when that file is there. Takes filmed with the music off must not have that line.
- Copy `ownerNotes` into the next week file: the story writer gets them.
- Week 1 was filmed with the music on. The clean effects of T4c, T6, T9 and T16 were rebuilt from the game's own sound files at the seconds measured in the recording (`detect.py` and `rebuild.py`, beside the footage).

## To test, weakly proven: 10 rules from the research (2026-12-22)
Source: `C:\Users\Itay Berko\Desktop\game3\docs\research\video-interest-2026-12-22.md` (before/after examples, sources, new ideas, what to measure). It rests on seven videos and one person's taste. These rules are notes only, not planner code: rules in code belong to the app's story-first filming.
1. The main thing changes every 2 s and is never the same for over 3 s. Camera moves do not count. (guess)
2. Open a question and hide the answer: the result is in no frame before the last 4 s. (medium; he liked 07 with the result shown first, so test both)
3. One thing goes wrong or turns at 50-80%. (medium)
4. Each line adds a joke, a number or a problem. If nothing is lost without it, rewrite it. (guess)
5. First line: at most 7 words, complete in frame 1. (weak)
6. Start and end differ hugely: the plan says "from X to Y". (guess)
7. We see a face by 3 s and at the turn. In first-person cooking, the guest at the end is enough. (examples only)
8. Stop within 1.5 s of the payoff, on a picture that leads into frame 1. (weak)
9. One music, game effects in front: about 6 dB above the music, which drops at the turn. (one music is the owner's rule; the rest is to test)
10. Captions never cover food, face or action. (marked a guess there, but the owner's wide-shot feedback already asks for it for food)

Change one rule per pair of videos, and trust a rule after about 5 pairs agree.
Conflict to settle: the research's idea 1 (dirty plates) is a dishwashing story, which was ruled out earlier. Ask the owner before using it.
