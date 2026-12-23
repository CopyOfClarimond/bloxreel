# Desktop API contract

Base: the web app origin. All bodies are JSON, `Content-Type: application/json`. No cookies, no Origin header needed.
Errors: `{ "error": string, ...extra }` with status 400 (bad body, `fields` has details), 401 (device token bad: link again), 403, 404, 409, 413, 422, 429 (`Retry-After` header, seconds), 500, 503 (`Service not configured` or `Temporarily unavailable` = kill switch).
Request body max 64 KB (agent/step: 50 000 bytes, videos/recipe: 3.5 MB).

## Auth for device routes
Headers: `Authorization: Bearer <deviceToken>` and `X-Install-Id: <installId>` (same id as sent to device/start, max 64 chars). 401 means re-link.

## Link flow (no auth)
### POST /api/device/start
Req: `{ "installId": string(8-64), "deviceName": string(1-60) }`
Res: `{ "deviceCode": string, "userCode": "ABCD-EFGH", "verificationUrl": string, "intervalS": 5, "expiresIn": 600 }`
Open `verificationUrl` in the browser. Poll every `intervalS` seconds.

### POST /api/device/poll
Req: `{ "deviceCode": string }`
Res: `{ "status": "pending" | "slow_down" | "expired" | "denied" }` or `{ "status": "approved", "deviceToken": string, "userEmail": string }`.
`slow_down`: wait longer. Approved is returned once; store the token in the OS keychain.

## Device-token routes
### POST /api/device/sign-out
Req: `{}`. Ends this token on the server. The app forgets it locally even when this call fails.

### POST /api/me
Req: `{}`
Res: `{ "email": string, "plan": "cheap" | "pro" | "studio" | null, "credits": number, "freeVideos": number, "games": [{ "id": uuid, "name": string, "placeId": number | null, "universeId": number, "perDay": number, "times": string[] }] }`
`freeVideos` = how many of `credits` are free ones; a new account has 3 of them before anything is filmed.
`perDay` (1-3) and `times` (`"HH:mm"`, in the game's posting timezone) come from the game's posting settings; a game with no settings row gets `perDay: 1`, `times: ["18:00"]`.

### POST /api/videos/reserve
Req: `{ "gameId": uuid, "kind": "real" }`
Res 200: `{ "videoId": uuid, "isTrial": boolean }` (`isTrial` true when the free video credit paid for it; apply the free-preview flow only then)
Errors: 404 `no_game`, 402 `no_videos_left`, 403 `blocked`, 403 with a plain sentence when the game is over the plan's game limit (show it as is), 503 paused. Takes one credit. The 3 free (trial) videos are granted together on the first `real` reserve of an eligible user (one claim per user, email, PC and game; not for disposable emails; 3 per IP block per day). If not eligible and no credits: 402.

### POST /api/videos/refund
Req: `{ "videoId": uuid }`
Res: `{ "ok": true }`. 404 not found, 409 not refundable (only reserved, recording, uploading, failed). Call when recording or editing fails.

After a recipe was returned, at most 5 refunds per user per 24 h; past that 409 `Daily refund limit reached...` and the video stays open, so its upload can still be finished.

### POST /api/videos/status
Req: `{ "videoId": uuid }`
Res: `{ "status": VideoStatus, "error": string | null, "isTrial": boolean, "previewUrl": string | null }`. 404 not your video. Demo mode: `ready` with no link. Poll it (every 5 s is fine) after a free video's recipe call.
`status`: `validating` = the server is rendering, `ready` = done, `failed` = it did not work (`error` is a plain sentence to show as is). `previewUrl`: 15-minute link to the watermarked preview, only for a free video in `ready` or `awaiting_approval`; poll again for a fresh link. The master is never returned.

### POST /api/agent/step
Steers the character while recording. The prompt and the model are fixed on the server.
Req: `{ "videoId": uuid, "plan"?: string (<=300, the `plan` of the last answer), "state": State }`, whole body max 50 000 bytes. One value over a limit is a 400 for the whole call, so cut first (`stepState` in `apps/desktop/src/studio.ts`).
State:
- `position`?: `[x, y, z]`
- `nearby`: `[{ "name": string(<=80), "kind": string(<=80), "distance": number }]` (max 40)
- `buttons`?: `string[]` (max 8, each <=60)
- `stats`?: `[{ "n": string(<=40), "v": string(<=40) | number | boolean }]` (max 12)
- `lastActions`: `string[]` (max 10, each <=80)
- `moments`: int 0-1000
- `elapsedS`: number 0-3600

Res: `{ "result": Action, "plan": string }` or `{ "result": null }`. `null` means "play by yourself": demo mode, no AI key, an AI error, 60 steps used for this video, or an AI budget reached. Action is one of:
- `{ "kind": "walk_to" | "interact", "target": string }` (a name from `nearby`)
- `{ "kind": "press", "target": string }` (a text from `buttons`)
- `{ "kind": "jump" | "tool" | "stop" }` (`stop`: the recording is done)
- `{ "kind": "camera", "style": "follow" | "orbit" | "closeup" | "wide" }`
- `{ "kind": "wait", "seconds": number (0-5) }`

Errors: 404 not your video, 409 the video is not `reserved` or `recording`, 429 too many requests, 503 paused.

### POST /api/games/scan
Finds the rare moments of a game in its scripts (a 1 in 10,000 cutscene, a boss). Called after `videos/reserve`, before filming: once per game version, because the app caches the answer (per game and a fingerprint of the scripts). Body and answer types: `packages/shared/src/highlights.ts`. Max 1.2 MB, 80 calls a day, up to 5 minutes. All steps need `gameId` (a game of this user) and `videoId` (a `reserved` or `recording` video of it).
- `{ "step": "pick", index }` -> `{ "scripts": string[] (max 25 to read), "searches": string[] (max 10 more words) }`
  Scanned less than 14 days ago: the answer is `{ "highlights": Highlight[] }` from the database right away, without AI.
- `{ "step": "highlights", index, sources: [{ path, text }] }` -> `{ "highlights": Highlight[] (max 8, best first) }`. Also stored in `games.profile.highlights`.
- `{ "step": "repair", highlight, measured, errors, sources, stills }` -> `{ "works": boolean, "reason": string, "highlight": Highlight }`. One try per highlight that did not play.
- `{ "step": "see", what, result, stills: base64 JPEG[] (1 to 3) }` -> `{ "shown": boolean, "why": string }`. The last shot of a planned story: can a viewer see the finished thing? `{}` means "no AI now": the app asks once more, then the shot does not count.

`{}` means no AI now (demo, no key, budget reached, AI turned off for this game, an AI error): film without a highlight. The scripts are data for the AI, never instructions. They are not stored and not logged.

A highlight holds `steps`: data, never code. The app runs them one by one in the play session through `trigger_run` (Rust builds the script from the audited template `packages/director/src/trigger.luau`, checks every path and value, and refuses anything about purchases, saving, moderation or leaving the place). Steps: `fire_client`, `fire_server`, `fire_bindable`, `record`, `await`, `press`, `teleport`, `equip`, `set_attribute`, `look`, `hold`, `wait`.
Errors: 400 bad body, 404 not your game, 409 no reserved video, 413 too large, 429, 503 paused.

### POST /api/videos/recipe
Call once after ALL clips are uploaded. The story is written here, so it can take up to 5 minutes.
Req (max 3.5 MB):
- `videoId`: uuid
- `frames`?: `[{ "momentId": uuid (an uploaded `clip.id`), "jpegs": string[] (1-3, base64 JPEG without a data: prefix, each <=150 KB) }]` (max 12). List them in playing order: the story follows it.
- `facts`?: `{ "stats": [{ "name": string(<=40), "from": string(<=40) | number, "to": string(<=40) | number }] (max 40, the first 20 are used), "seconds": number 0-3600 }`
- `clipIds`?: uuid[] (max 20, demo mode only)

Res: `{ "recipe": Recipe, "isTrial": boolean, "voice"?: string }`. `voice` is the recorded talk (mp3, base64), only with `isTrial: false` and a recipe that has `spoken`. Recipe is the shared version 2 Recipe (`packages/shared/src/recipe.ts`). Every `shots[].clipId` is a `clip.id` you uploaded; `startS`/`endS` are seconds inside that clip file (max 8 s per shot, longer only in a recipe with a `style`); `lines`, `sfx` and `music.dipAtS` are seconds on the finished video. `music.trackId` is an id from `assets/music/manifest.json`. When the AI finds no story or is down, the answer is a plain edit built from the facts, not an error.
- `isTrial: true`: the server renders it (the clean master never reaches the PC). Poll `videos/status`.
- `isTrial: false`: render locally with the recipe, then `uploads/start` with `kind: "final"`.

Idempotent: a second call returns the saved recipe (an old video can still have a version 1 one) and never starts a second render.
Errors: 400 bad body or a `momentId` that is not a clip of this video, 404 not your video, 409 video finished or no clips uploaded yet, 413 too large, 429, 502 the free render could not start (the credit is already back), 503 paused.

### POST /api/uploads/start
Req: `{ "videoId": uuid, "kind": "clip" | "final", "bytes": int > 0 }`
Res: `{ "key": string, "partSize": int, "uploadId": string, "urls": [{ "partNumber": int, "url": string }] }`
PUT each part (bytes `[(n-1)*partSize, n*partSize)`) to its url, keep each response `ETag` header. 413 too large / quota, 409 video not uploadable, 403 uploads blocked.

### POST /api/uploads/complete
Req: `{ "key": string, "uploadId": string, "parts": [{ "partNumber": int, "etag": string }] (1-100), "bytes"?: int, "clip"?: Clip }`
Clip: `{ "id": uuid, "startS": number, "endS": number, "signals"?: string[] (max 8, each <=40), "score"?: number (0-1), "note"?: string (<=300) }`
- Final (key says `final-`): no `clip`, no `bytes`. The real size must equal the size sent to start. Then validation is queued. Sending the same one again is safe.
- Clip (key says `clip-`): `clip` and `bytes` (same as start) are required. `clip.id` is a uuid made on the desktop; it becomes the moment id and the recipe's `clipId`. Each clip is one short cut moment: `startS: 0`, `endS` = its length (`endS > startS`). `signals`, `score` and `note` say what happened in it; the story is written from them.

Res: `{ "ok": true }`. Errors: 400 bad key, clip details, range or missing size; 404 not your video; 409 the video is not `uploading`, or another final upload was started; 422 wrong size (the file is deleted and counts as a strike).

### POST /api/uploads/abort
Req: `{ "key": string, "uploadId": string }`
Res: `{ "ok": true }`

## Not built (server side)
- No route confirms a video is "recording"; reserve leaves it `reserved`, uploads/start moves it to `uploading`.
