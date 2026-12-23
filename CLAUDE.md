# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project overview

Live Audio Visualizer: a static, zero-dependency web app (vanilla JS + HTML5 Canvas 2D + Web Audio API) that renders real-time visualizations from three audio sources: microphone, PC/system audio (via screen-share loopback), or an uploaded audio file. It also identifies the playing song and shows timed lyrics. Deployed to GitHub Pages at https://tanishq-haldiya.github.io/Live-Audio-Visualizer/ straight from `main` (no build step).

## Running locally

There is no build, no package manager, no test suite, and no linter. Serve the folder over HTTP (`getUserMedia` / `getDisplayMedia` need a secure context, and `localhost` counts):

```powershell
python -m http.server 8080
```

Then open http://localhost:8080 (`.claude/launch.json` has this as the `static` preview). `test_tone.wav` is a sample file for the upload path. Mic and PC-audio capture need a real user gesture and permission dialog, so verify those manually in a browser; the file-upload path is the easiest one to exercise automatically.

## Files

- `index.html`: markup only. Scripts load as plain globals in this order: `config.js`, `tags.js`, `lyrics.js`, `recognizer.js`, `nowplaying.js`, `helpersetup.js`, then `app.js`, which uses all of them. Welcome screen (`#welcomeScreen`) → visualizer (`#visualizerContainer`) with canvas, now-playing card (`#nowPlaying`), lyrics overlay (`#lyricsScroller` > `#lyricsList` of `.lyric` lines, plus the `#lyricsResync` button), bottom dock (`#dock`: source buttons, `#modeGroup` mode buttons with `data-mode`, lyrics/fullscreen/settings), tabbed settings drawer (`#settingsDrawer`, `inert` while closed), FPS counter and error dialog. Element IDs are looked up directly by `app.js` and `lyrics.js`. Icons are inline SVGs that use `currentColor`.
- `app.js`: one class, `AudioVisualizer`, instantiated on `DOMContentLoaded` and exposed as `window.visualizer` for debugging. Owns the audio graph, rendering and UI, and wires up the lyrics modules.
- `config.js`: `window.LAV_CONFIG.recognizeEndpoint` is the deployed Worker URL. If empty, recognition is off. For local testing, `localStorage['lav.recognizeEndpoint']` overrides it.
- `tags.js`: `AudioTags.read(file)` parses ID3v2.2–2.4/ID3v1, FLAC and Ogg/Opus Vorbis comments, and falls back to an `Artist - Title` filename.
- `lyrics.js`: `LrcParser`, `LyricsService` (LRCLIB lookup with scoring, retry on 429, cache in localStorage) and `LyricsController` (scrollable lyrics list with auto-follow (or, for `kind: 'plain'` results, the unsynced text via `parsePlain` with no current line and no following): user wheel/touch/keys pause following for 4 s; click-to-seek via `onSeek` for files; now-playing card, Settings → Lyrics tab, lyric style settings, alternative lyric versions, offsets, keys `[` `]` `L` `V`).
- `recognizer.js` + `capture-worklet.js`: `SongRecognizer` keeps a 15 s mono ring buffer (filled by an AudioWorklet, with a ScriptProcessor fallback), sends 16 kHz WAV clips to the Worker, schedules re-checks, and tracks song position.
- `nowplaying.js` + `helper/`: `NowPlayingHelper` polls `helper/now-playing.ps1` (Windows PowerShell 5.1, started with `helper/start-helper.cmd`), which serves Windows' media-control data (title, artist, position, play state) on `http://localhost:8788/now`. Keep the `.ps1` ASCII-only. `helper/lyrics-helper.zip` is what visitors download: rebuild it after changing any helper file with `Compress-Archive -Force -Path helper\start-helper.cmd,helper\now-playing.ps1,helper\README.md -DestinationPath helper\lyrics-helper.zip`.
- `helpersetup.js`: `HelperSetup`, the `#helperDialog` opened by any `[data-open-helper]` button (welcome screen, card, Settings → Lyrics): download, steps and a live check through `NowPlayingHelper.check()`.
- `worker/`: a Cloudflare Worker (`src/index.js`, `wrangler.toml`) that signs ACRCloud identify requests with the secret and returns a trimmed match. It is deployed separately with `npx wrangler deploy`; setup is in `worker/README.md`. It is not part of the static site.
- `style.css`: lines ~1–749 are a pasted generic design system (CSS variables, `.btn`, `.form-control`, `.status--*`, light/dark tokens, ending at `/* END PERPLEXITY DESIGN SYSTEM */`). After that comes a partially duplicated second token block and then the app-specific styles. The player UI section starts with tokens on `.visualizer-container` (`--ui-accent`, `--ui-glass`, ...) and covers the dock, now-playing card, drawer (switches, segmented controls), the centred lyrics column (`.lyric`, `.is-current`, `.is-near`; variants `--backdrop`, `--palette`, `--seekable`, `.lyrics-focus`), the `.ui-idle` fade, the error dialog, and a mobile breakpoint where the dock wraps into two rows and the drawer sits above it. Put app-specific changes in that later section.
- `README.md`: user-facing docs; it covers features in detail. The repo has no license file, so don't add license badges or links unless one is added.

## Architecture (`app.js`)

**Audio graph.** `setupAnalyser()` creates a fresh `GainNode` → `AnalyserNode` each time a source starts. Sources:
- `startMicrophone()`: `getUserMedia` with echo cancellation, noise suppression and AGC disabled (falls back to `{audio: true}`). Mic is **not** routed to `destination`, which avoids feedback.
- `startSystemAudio()`: `getDisplayMedia({video: true, audio: {systemAudio: 'include'}})`. Video tracks are stopped right away; a `NotAllowedError` (the user cancelled) returns silently; an audio track's `onended` (the browser's "Stop sharing" bar) calls `stopAudio()`. Not routed to `destination`.
- `handleFileUpload()` / `playAudioBuffer()`: decodes into a looping `AudioBufferSourceNode`, routed to **both** the analyser and `destination` so it is audible.

`audioSourceType` (`'mic' | 'system' | 'file' | 'none'`) drives behaviour elsewhere. `stopAudio()` tears down source and stream tracks, resets the file input and `systemAudioCutoffBin`, and updates buttons and status.

**Render loop.** `startAnimation()` runs one `requestAnimationFrame` loop for the page's lifetime (started from `showVisualizer`). Each frame: FPS counter, a translucent black fill for motion trails (skipped for the spectrogram), `getByteFrequencyData`, then dispatch on `settings.visualizationType`:
- `bars` → `drawFrequencyBars()`: symmetric bars around the horizontal centre line.
- `circular` → `drawCircularSpectrum()`
- `waveform` → `drawWaveform()`: uses its own `Float32Array` of length `fftSize` (`getFloatTimeDomainData`), adaptive auto-boost, `Math.tanh` soft limiting, midpoint quadratic-curve spline, and a glow pass plus a white core pass.
- `spectrogram` → `drawSpectrogram()`: scrolls the canvas down with `drawImage(canvas → canvas)` and paints a new top row, so it must not get the trail fill.
- `particles` → `updateParticles()` + `drawParticles()`: 120 particles whose speed scales with the bottom 10% of bins (bass).

**Gain is applied twice on purpose:** `settings.gain` sets `gainNode.gain` *and* multiplies bar, circle and waveform heights in the draw functions.

**Spectrum width (`getActiveBinCount()`).** In `system` mode it tracks the stream's real high-frequency ceiling (lossy codecs cut off around 15.5–16 kHz). It scans bins between 12 kHz and 22 kHz for the highest bin above 2, expands right away, and decays slowly (−0.025 bins/frame). Bars, circular and spectrogram then stretch that range across the full width. Mic and file modes use all `bufferLength` bins. Bin 0 (DC) is replaced with `dataArray[1] * 0.5` in bars/circular.

**Colour schemes.** `this.colorSchemes` maps a name to an array of hex strings (hex only, because `hexToRgba` / `interpolateHex` slice `#rrggbb`). `gradient`, `sunset` and `neon` are "gradient modes" (continuous blending: bars use the precomputed `getBlendTable()`, because canvas gradient fills are slow without GPU acceleration; `gradient` uses HSL hue in circular mode). The others pick discrete colours per bin. To add a scheme, add it to `colorSchemes` **and** as an `<option>` in `#colorScheme`. Spectrogram and particles index `colorSchemes[name]` without a fallback, so the key must exist.

**Auto-fade UI.** `setupInactivityFade()` adds `.ui-idle` to the container after 2.5 s of no mouse, key or touch input, but only while `isPlaying`, and never while hovering the dock, drawer or card, while the drawer is open, while an error is shown, or while an input has focus. It exposes `this.resetUiIdle`, which source start/stop and `toggleSettings` call.

**Settings.** `settings` = `{fftSize, smoothingTimeConstant, gain, visualizationType, colorScheme}`, kept in sync with the DOM controls. Changing the FFT size reallocates `dataArray` on the live analyser. `setVisualization(type)` (dock buttons, keys `1`–`5`) clears the canvas to black and re-seeds particles. Other keys: `F` fullscreen, `S` settings, `Esc` close drawer. The lyrics keys live in `LyricsController`.

## Lyrics & song recognition

- **Track + clock model:** `LyricsController.setTrack({title, artist, album?, duration?})` fetches lyrics; `setClock(fn)` supplies a function returning the song position in seconds. `update()` runs every animation frame and only touches the DOM when the line index changes; it also sets the karaoke fill `--p` each frame. `setWaiting(text)` shows a status line when no track is known.
- **Files:** `handleFileUpload` reads tags in parallel with decoding. `getFilePosition()` = `(ctx.currentTime − fileStartTime − output/base latency) mod duration`. Exact, no recognition. `seekFile(t)` restarts the buffer source at an offset (used when a lyric line is clicked in file mode).
- **PC audio / mic:** `startRecognition()` attaches `SongRecognizer` to `this.source` (only when *Identify songs with ACRCloud*, `autoIdentify`, is on; it is off by default). The clip must contain ≥6 s of continuous non-silent audio. Song position at the end of the clip = `db_end_time_offset_ms + (clipMs − sample_end_time_offset_ms)`, falling back to `play_offset_ms`. Both are logged with `console.debug('[recognizer] match', …)` for calibration; in a live recording, repeated matches of the same song agreed on its start time to within about 0.4 s. On the same `acrid`, it re-anchors only when drift > 0.35 s. More than 3 s of silence freezes the clock (pause), and resuming shifts the anchor. Back-off on no match: 8/12/20/45/90 s. Codes 3003/3015 back off 600/60 s.
- **Request budget:** ACRCloud's free plan allows 1000 recognition requests (per day, as far as observed) and 2 QPS, so re-checks are sparse: `CONFIRM_SEC` (45 s) after a new match, then `SAFETY_SEC` (90 s), plus one just after the song's expected end. Song changes in between are caught by `onGap()`: a silence of `GAP_SEC` (one ~0.09 s capture chunk, counted in samples so main-thread stalls don't count) schedules an identify `FRESH_CLIP_SEC` (6 s) later using only audio from after the gap (`freshSince`), at least 10 s after the previous request. That spacing doubles up to 90 s while a song's own gaps keep changing nothing (`falseGaps`), and is 45 s after repeated misses, because speech is full of gaps. In a 17-minute recording of real PC audio, all 7 track changes had a gap of 0.9 s or more and no song contained even one silent chunk. Seeking within a song leaves no trace: in a second recording at 5 ms resolution, a 42 s jump had no silence, click or level dip that stood out from the music. Comparing spectral shape was tried and dropped: it caught 3 of 7 changes with 5 false alarms, and no threshold separated the two. Gapless or crossfaded changes have no silence, so they wait for the end-of-song check or the safety net. **Jumps within a song** are therefore only noticed at the next scheduled check; clicking a lyric line in live modes calls `setPosition()` (instant re-anchor, then a confirming request), and `identifyNow()` on a known song waits for ~6 s of audio from after the jump. `blockedUntil` stops all automatic requests during a 3003/3015 back-off. Every request is logged as `[recognizer] request #N`.
- **Windows helper (PC audio only):** `startRecognition()` tries `NowPlayingHelper` first when *Use Windows media info* is on; its `onUnavailable` calls `attachRecognizer()`, and `onTrack` detaches the recognizer, so only one is ever active. It polls every 500 ms (every 15 s when the helper isn't running), needs two matching answers before announcing a song, and hands over to recognition after two empty answers or when the player is paused but sound continues for 5 s. Clicking a lyric line shifts the lyrics for that song only (`shift`), because the player's position is exact. **Re-identify** always undoes a clicked line: `helper.resync()` drops the shift, and `recognizer.identifyNow()` restores `matchedAnchor` before sending a request, so it works without quota. It is on by default on Windows (`useHelperByDefault`), and ACRCloud is off by default everywhere (`useAcrcloudByDefault`); with neither available, `showSongSourceHint()` explains on the card. Saved values of both settings count only with `sources: 2` in the saved settings; older ones were the previous defaults. The helper checks the `Origin` against an allowlist and rejects non-local clients; keep both checks.
- **Offsets** are saved separately for each source type (`file`/`system`/`mic`) in `localStorage['lav.lyricsSettings.v1']`. Positive = lyrics later.
- **Testing without ACRCloud keys:** set the endpoint override to a fake URL and monkey-patch `window.fetch` in the console to return a fake `{code: 0, match: {...}}`. `SongRecognizer.encodeWav` can synthesize test files, and a file named `Artist - Title.wav` exercises the whole file path.
- **Privacy:** audio leaves the device only in mic/system mode with ACRCloud turned on by the user and the Windows helper not supplying the song, and the UI says so. Keep it that way.

## Conventions

- **Cache-busting:** `index.html` loads every script and the stylesheet with `?v=N` (and `recognizer.js` loads `capture-worklet.js?v=N`). Bump the matching `?v=` number whenever you change that file, so GitHub Pages visitors don't get stale cached assets (past commits do this every time).
- Keep the site dependency-free and build-free: no npm, bundlers, frameworks, or scripts pulled from CDNs. The only exception is `worker/`, which uses `wrangler`. Never put API secrets in client files; they belong in Worker secrets.
- 4-space indentation, ES6 class methods, `document.getElementById` lookups, comments explaining the *why* of the audio/DSP choices.
- Commit messages: imperative, descriptive single line (e.g. "Add auto-fade UI on cursor inactivity with instant wake-up on movement").
- When adding a user-visible feature, update `README.md` (features list / how-to) to match.
