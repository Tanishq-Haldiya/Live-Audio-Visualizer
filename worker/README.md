# Song-recognition Worker

A small Cloudflare Worker that lets the visualizer identify songs from PC audio or the microphone. The browser sends a ~10 s, 16 kHz mono WAV clip to `POST /identify`. The Worker signs the request with your ACRCloud secret, forwards it to ACRCloud, and returns a trimmed result:

```json
{ "code": 0, "msg": "Success", "match": { "acrid": "…", "title": "…", "artists": ["…"], "album": "…",
  "duration_ms": 267000, "play_offset_ms": 61200, "sample_end_time_offset_ms": 9800, "db_end_time_offset_ms": 61000, "score": 100 } }
```

`code` uses ACRCloud's status codes: `0` match, `1001` no match, `3003` quota used up, `3015` rate limited. `-1` means a Worker or network error.

The secret key stays in Cloudflare, so the site itself can stay static on GitHub Pages.

## Setup

You need Node.js 18+ (for `npx wrangler`), a free Cloudflare account, and an ACRCloud account.

1. **ACRCloud:** in the ACRCloud console, create an *Audio & Video Recognition* project. Pick the "Line-in Audio"/recorded-audio type and attach the ACRCloud Music bucket. Note the project's **host**, **access key** and **access secret**. Check the console for current free-trial and pricing terms; each recognition request counts against your quota.
2. **Configure:** in `wrangler.toml`, set `ACR_HOST` to your project's host and check `ALLOWED_ORIGINS`.
3. **Deploy:**
   ```powershell
   cd worker
   npx wrangler login
   npx wrangler secret put ACR_ACCESS_KEY
   npx wrangler secret put ACR_ACCESS_SECRET
   npx wrangler deploy
   ```
   Wrangler prints the Worker URL, e.g. `https://lav-recognize.<you>.workers.dev`.
4. **Point the site at it:** set `recognizeEndpoint` in [`../config.js`](../config.js) to `https://lav-recognize.<you>.workers.dev/identify`, bump `config.js?v=` in `index.html`, and push.

## Local development

Create `worker/.dev.vars` (gitignored):

```
ACR_ACCESS_KEY=...
ACR_ACCESS_SECRET=...
```

Run `npx wrangler dev` (it serves on `http://localhost:8787`). Then, in the visualizer's browser console:

```js
localStorage.setItem('lav.recognizeEndpoint', 'http://localhost:8787/identify')
```

Remove that override with `localStorage.removeItem('lav.recognizeEndpoint')`.

## Abuse protection

- Only origins listed in `ALLOWED_ORIGINS` are accepted. Browsers enforce this; scripts can fake the `Origin` header, so it is a speed bump, not real auth.
- Only WAV bodies up to 1 MB are accepted.
- Per-IP spacing of 4 s is applied in memory, best-effort and per Worker instance. For a real limit, enable the commented-out `[[ratelimits]]` binding in `wrangler.toml` (check Cloudflare's current docs for the syntax) or add a rate-limiting rule in the Cloudflare dashboard.
- Also set a request cap or alert in the ACRCloud console, so a leaked endpoint can't run up a bill.

## Calibrating sync

The browser console logs each match as `[recognizer] match …` at the verbose/debug level. It shows both the position the app works out from the `*_time_offset_ms` fields and ACRCloud's `play_offset_ms`. If lyrics are consistently early or late for PC audio, compare the two on a few songs. Users can also nudge timing with `[` / `]`.

## Request budget

Every recognition request counts against the ACRCloud quota (the free trial allows 1000 requests and 2 per second). To make it last, the app re-checks a recognised song only about 45 s after the match, then every ~90 s, and once just after the song should have ended. It also re-identifies after a silence of about 0.1 s or more, because players leave a short gap between tracks; songs with gaps of their own are checked less and less often. Without a gap (jumping within a song, gapless playback, crossfade) a change can take up to ~90 s to notice; use **Re-identify** on the card, or click the lyric line you hear.

Each request is logged in the browser console (verbose level) as `[recognizer] request #N`.
