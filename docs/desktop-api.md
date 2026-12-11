# Desktop API contract

Base: the web app origin. All bodies are JSON, `Content-Type: application/json`. No cookies, no Origin header needed.
Errors: `{ "error": string, ...extra }` with status 400 (bad body, `fields` has details), 401 (device token bad: link again), 403, 404, 409, 413, 422, 429 (`Retry-After` header, seconds), 500, 503 (`Service not configured` or `Temporarily unavailable` = kill switch).
Request body max 64 KB (agent/step: 50 000 bytes).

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
### POST /api/me
Req: `{}`
Res: `{ "email": string, "plan": "cheap" | "pro" | null, "credits": number, "games": [{ "id": uuid, "name": string, "placeId": number | null, "universeId": number, "perDay": number, "times": string[] }] }`
`perDay` (1-3) and `times` (`"HH:mm"`, in the game's posting timezone) come from the game's posting settings; a game with no settings row gets `perDay: 1`, `times: ["18:00"]`.

### POST /api/videos/reserve
Req: `{ "gameId": uuid, "kind": "real" | "ai" }`
Res 200: `{ "videoId": uuid, "isTrial": boolean }` (`isTrial` true when the free video credit paid for it; apply the free-preview flow only then)
Errors: 404 `no_game`, 402 `no_videos_left`, 403 `blocked`, 503 paused. Takes one credit. A free (trial) video is granted automatically on the first `real` reserve of an eligible user (one per user, email, PC and game; not for disposable emails; 3 per IP block per day). If not eligible and no credits: 402.

### POST /api/videos/refund
Req: `{ "videoId": uuid }`
Res: `{ "ok": true }`. 404 not found, 409 not refundable (only reserved, recording, uploading, failed). Call when recording or editing fails.

### POST /api/agent/step
Only the Director step exists. There are no plan, score or captions routes yet (see "Not built").
Req: `{ "videoId": uuid, "state": { "position"?: any, "nearby": [{ "name": string(<=80), "kind": string(<=80), "distance": number }] (max 40), "lastActions": string[] (max 10, each <=80), "moments": int, "elapsedS": number } }`
(Older form accepted: `toolResults: unknown[]` whose LAST entry is that state object.) Whole body max 50 000 bytes.
Res: `{ "result": Action }` where Action is exactly one of:
- `{ "kind": "walk_to", "target": string }` (target is a name from `nearby`)
- `{ "kind": "interact", "target": string }`
- `{ "kind": "jump" }`
- `{ "kind": "camera", "style": "follow" | "orbit" | "closeup" }`
- `{ "kind": "wait", "seconds": number (0-5) }`
- `{ "kind": "stop" }` (the video's recording is done)
Demo mode and any unusable brain output return `{ "result": { "kind": "wait", "seconds": 1 } }`. There is no `done`, `toolCalls` or `recipe` field: `stop` means done.
Video must be `reserved` or `recording`; 409 otherwise. 429 after 60 steps or $0.60 of AI spend for one video. 400 on a bad state.

### POST /api/videos/recipe
Call once after ALL clips are uploaded (every `uploads/complete` for the clips returned ok).
Req: `{ "videoId": uuid, "clipIds"?: uuid[] (demo mode only: clip ids to build the demo recipe from) }`
Res: `{ "recipe": Recipe, "isTrial": boolean }`. Recipe is the shared Recipe (`@bloxreel/shared`, same type as `@bloxreel/editor` takes): `{ version: 1, format, hookId, hookText, videoType, lengthS, shots: [{ clipId, startS, endS }], captions: [{ text, atS }], music: { trackId, energy }, endCard: { gameName, cta }, experimental, language: "en" }`. Every `shots[].clipId` is a `clip.id` you uploaded; `startS/endS` are seconds inside that clip file (max 8 s per shot).
- `isTrial: true`: the server renders both files itself (the clean master never reaches the PC). Stop; poll the video via the web/dashboard.
- `isTrial: false`: render locally with the recipe, then `uploads/start` with `kind: "final"`.
Idempotent: a second call returns the saved recipe and never starts a second render. 404 not your video, 409 video finished or no clips uploaded yet, 503 paused. Same rate limit and pause as `videos/reserve`.
Clips: the server assumes whole uploaded recording segments (about 30 s each, up to 12; `clip.startS 0`, `endS` = clip duration) and needs no event times. It picks shots as trimmed windows inside the clip files (max 8 s each, starting at the clip start unless the plan says otherwise), best-ranked clips first; with no ranking it takes them in stored order until about 15 s.
No captions are written here; post copy is written server-side after the final video validates.

### POST /api/uploads/start
Req: `{ "videoId": uuid, "kind": "clip" | "final", "bytes": int > 0 }`
Res: `{ "key": string, "partSize": int, "uploadId": string, "urls": [{ "partNumber": int, "url": string }] }`
PUT each part (bytes `[(n-1)*partSize, n*partSize)`) to its url, keep each response `ETag` header. 413 too large / quota, 409 video not uploadable, 403 uploads blocked.

### POST /api/uploads/complete
Req: `{ "key": string, "uploadId": string, "parts": [{ "partNumber": int, "etag": string }], "bytes"?: int, "clip"?: { "id": uuid, "startS": number, "endS": number, "last": boolean } }`
- `kind final` (key says `final-`): no `clip`, no `bytes`. Server checks the real size equals the size sent to start (mismatch: object deleted, strike, 422), then queues validation.
- `kind clip` (key says `clip-`): `clip` and `bytes` (same bytes as start) are required. `clip.id` becomes the moment id (generate the uuid on the desktop): recipe shots must use this id as `clipId`; the server renders by matching `clipId` to it. `startS`/`endS` are only stored (must satisfy `endS > startS`); the renderer uses the recipe's shot times, which are seconds inside the uploaded clip file. `startS: 0, endS: <clip duration>` is correct. `last` is accepted and ignored: use `/api/videos/recipe` once all clips are up.
Res: `{ "ok": true }`. 409 if the video is not in `uploading`.

### POST /api/uploads/abort
Req: `{ "key": string, "uploadId": string }`
Res: `{ "ok": true }`

## Not built (server side)
- No route confirms a video is "recording"; reserve leaves it `reserved`, uploads/start moves it to `uploading`.
