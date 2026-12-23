# Live Audio Visualizer 🎵⚡

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-brightgreen?style=for-the-badge&logo=github)](https://tanishq-haldiya.github.io/Live-Audio-Visualizer/)
[![Vanilla JS](https://img.shields.io/badge/Vanilla-JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![HTML5 Canvas](https://img.shields.io/badge/HTML5-Canvas-E34F26?style=for-the-badge&logo=html5&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API)
[![Web Audio API](https://img.shields.io/badge/Web%20Audio-API-teal?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)

A high-performance, real-time web audio visualizer built with vanilla JavaScript, HTML5 Canvas, and the Web Audio API — that also **recognizes the song you're playing and shows its lyrics in sync**.

Capture **internal PC audio (Spotify, YouTube, games)**, your microphone, or a local file, watch it across five visualization modes, and sing along with automatically detected, time-synced, scrollable lyrics.

🌐 **Live Website**: [https://tanishq-haldiya.github.io/Live-Audio-Visualizer/](https://tanishq-haldiya.github.io/Live-Audio-Visualizer/)

> [!IMPORTANT]
> **Want lyrics for the music playing on your PC?** The website alone can't see which song is playing. You also need the small, free **Windows helper**, running on your own PC: **[download it](https://tanishq-haldiya.github.io/Live-Audio-Visualizer/helper/lyrics-helper.zip)**, extract the ZIP, and double-click `start-helper.cmd`. [Full steps](#getting-lyrics-for-pc-audio). The visualizer itself, and lyrics for uploaded files, work without it.

---

## ✨ Features

### 🎤 Automatic Song Detection & Timed Lyrics
- **Exact sync on Windows (default)**: [Run the small Windows helper](#getting-lyrics-for-pc-audio) on your PC and PC audio mode takes the song and position from Windows' media controls. Lyrics follow jumps and song changes in about a second, and no audio leaves your PC.
- **ACRCloud recognition (optional, off by default)**: For the microphone, or PC audio without the helper. Turn on **Settings → Lyrics → Identify songs with ACRCloud**, and a ~10 s clip is identified with [ACRCloud](https://www.acrcloud.com) audio fingerprinting through a small Cloudflare Worker. To save requests it re-checks once about 45 s after a match, then every ~90 s, plus right after the song should end. In between, it listens for the short silence players leave between tracks, so skipping to another song is usually picked up in about 8-10 s. Jumping within a song leaves no silence, so click the line you hear (or **Re-identify**) to catch up straight away. Lyrics pause while the audio is silent.
- **Works with any language**: Lyrics come from [LRCLIB](https://lrclib.net), a free, open synced-lyrics database with English, Hindi, and many other languages.
- **Uploaded files need no recognition**: The song is read from the file's tags (ID3 for MP3, Vorbis comments for FLAC/OGG/Opus) or from an `Artist - Title` filename, and sync is exact because the position comes from the player itself. No audio leaves your device.
- **Synced, scrollable lyrics**: A centred column of every line. The current line is highlighted with a karaoke-style fill and kept in the middle of the screen, and lines fade towards the edges. Scroll with the wheel, touch or arrow keys to browse; auto-follow resumes after a few seconds or via **Back to current line**. For uploaded files, clicking a line jumps the song there. For PC audio and the microphone, click the line you're hearing to sync the lyrics to it instantly. Clicked one by accident? **Re-identify** on the card undoes it. If LRCLIB only has unsynced (plain) lyrics for a song, the full text is shown instead, without highlighting, for you to scroll through yourself.
- **Version-aware**: Lyrics are matched to the song's length. If a different edit is timed differently, switch between alternative timed versions from the now-playing card (`V`).
- **Timing controls**: Nudge lyrics ±0.25 s with `[` / `]`, saved separately for files, PC audio and microphone.
- **Lyrics styling**: Text size, a readability backdrop, a highlight coloured from the active palette, and a focus mode that dims the visualizer while lyrics show.

### 🎧 Triple Audio Source Engine
- **Direct PC Audio Capture**: Stream internal desktop audio (Spotify, YouTube, browser media, games, media players) directly into the visualizer. Pure digital stereo quality with zero microphone feedback or room noise.
- **Studio Microphone**: Raw, studio-quality microphone capture bypassing telephony voice compression filters, with 0 Hz electrical DC offset suppression.
- **Local File Upload**: Play local MP3, WAV, FLAC, or OGG tracks with simultaneous speaker playback and real-time analysis.

### 📊 5 Real-Time Visualization Modes
1. **Frequency Bars**: Symmetrical frequency bars extending evenly above and below a subtle center horizon line with continuous multi-color gradients.
2. **Circular Spectrum**: Radial frequency visualization radiating outward from a glowing 360° circular baseline.
3. **Smooth Waveform**: 32-bit floating-point time-domain oscilloscopic wave with $C^1$-continuous midpoint quadratic spline interpolation, soft-knee hyperbolic tangent (`Math.tanh`) limiting, and a dual-pass CRT laser phosphor glow.
4. **Spectrogram**: Hardware-accelerated waterfall spectrogram streaming continuous top-scanline frequency history at a locked 60 FPS.
5. **Reactive Particles**: Floating particle physics field with dynamic velocity impulses triggered by real-time bass kicks, mids, and treble hits.

### 🎛️ Player Interface
- **Floating dock**: One slim bar at the bottom for the audio source (PC audio, microphone, file, stop), the five visualization modes, the lyrics toggle, fullscreen, and settings. On phones it wraps into two rows.
- **Now-playing card**: Song title and artist, recognition state (Listening / Identifying / Recognized), a progress bar through the song, and quick actions for lyrics versions and re-identifying.
- **Settings drawer**: Tabs for Visuals, Audio, and Lyrics, plus a keyboard-shortcut reference.
- **Cinematic auto-fade**: After 2.5 s without mouse movement, the dock and cursor fade away and the now-playing card dims. Any movement, click, or key brings them back, and they stay visible while you're using the dock or settings.

### ⌨️ Keyboard Shortcuts
| Key | Action |
| --- | --- |
| `1` – `5` | Switch visualization mode |
| `L` | Show / hide lyrics |
| `[` / `]` | Lyrics earlier / later (0.25 s) |
| `V` | Next timed lyrics version |
| `F` | Fullscreen |
| `S` | Open / close settings |
| `Esc` | Close settings |

### 🧠 Intelligent Audio Processing & Dynamic Scaling
- **Dynamic Audio Stream Cutoff Tracking**: Streaming platforms (YouTube, Spotify) and lossy codecs (Opus, AAC, MP3) cap audio above ~15.5 kHz – 16 kHz. In PC Audio mode, the visualizer dynamically detects the active high-frequency ceiling of the audio stream and stretches bars to 100% of the canvas width, eliminating trailing dead bars.
- **Microphone Full-Spectrum Mode**: Retains the complete uncropped $0\text{ Hz} \to 24\text{ kHz}$ acoustic spectrum when microphone input is active.
- **32-Bit Float Audio Resolution**: Eliminates 8-bit integer quantization steps and staircasing in the waveform visualization.

### 🎨 Customizable Settings
- **Color Palettes**: Rainbow Gradient (default), Rainbow, Sunset Gradient, Cyberpunk Neon, Ocean, Fire, and Purple themes.
- **Sensitivity Slider**: Dynamic gain scaling from `0.1x` to `10.0x`.
- **FFT Size**: Selectable frequency resolution (`128`, `256`, `512`, `1024`, `2048` samples, default `2048`).
- **Temporal Smoothing**: Adjustable smoothing time constant (`0.0` to `0.9`).

---

## 🎧 How to Use

### Capturing Internal PC Audio (Spotify, YouTube, Games)
1. Click **Capture PC Audio** on the welcome screen, or the monitor icon in the dock.
2. In the browser share dialog:
   - Select the **Entire Screen** tab.
   - Check the **Share system audio** box at the bottom.
   - Click **Share**.
3. Play music from any app. The visualizer reacts instantly. For lyrics, set up one of the two options below.

> System-audio sharing works best in **Chrome or Edge on Windows**. Other browsers and operating systems may only offer to share a single tab's audio, or no audio at all.

### Getting Lyrics for PC Audio
| | Windows helper | ACRCloud |
| --- | --- | --- |
| **Setting** (Settings → Lyrics) | *Use Windows media info*, on by default on Windows | *Identify songs with ACRCloud*, off by default |
| **Setup** | Start a small script on your PC | None |
| **Works with** | PC audio, from players that appear in Windows' media controls | PC audio and microphone |
| **Song changes and jumps** | About a second | About 8-10 s for a new song; click the line you hear after a jump |
| **Limits** | None | A shared request quota |
| **Audio leaves your device** | No | Yes, short clips |

To use the helper:
1. [Download the helper](https://tanishq-haldiya.github.io/Live-Audio-Visualizer/helper/lyrics-helper.zip), then right-click the ZIP and choose **Extract All**. (It's also in the `helper` folder of this repository.)
2. In the extracted folder, double-click `start-helper.cmd` and keep its window open. Windows may warn you because it's a downloaded script; you can [read its code](helper/now-playing.ps1) first.
3. Play a song, then click **Capture PC Audio** on the site. If the browser asks to let the site reach your local network or device, allow it.

Everyone who wants lyrics has to run the helper on their own PC: a website can't start it for you, and allowing the browser permission alone isn't enough. **Get the Windows helper** on the site (welcome screen, now-playing card, and Settings → Lyrics) shows these steps and checks the connection.

If both are on, the helper is used first and ACRCloud takes over when the helper has no song. More in [`helper/README.md`](helper/README.md).

### Using Your Microphone
1. Click **Start with Microphone** on the welcome screen, or the microphone icon in the dock.
2. Grant microphone permission when prompted. To recognize songs playing nearby, turn on **Settings → Lyrics → Identify songs with ACRCloud**; the Windows helper only knows what your PC is playing.

### Uploading an Audio File
1. Click the file icon in the dock.
2. Pick a local audio file. Tagged files, or files named like `Artist - Title.mp3`, get lyrics automatically. A sample `test_tone.wav` is included in the repository.

### 🔒 Privacy
- **PC audio & microphone**: No audio leaves your device by default. Only while *Identify songs with ACRCloud* is on (Settings → Lyrics), short audio clips (~10 s) are sent to ACRCloud via the project's Cloudflare Worker to identify the song. Neither the app nor its Worker keeps the clips.
- **Windows helper**: Song details go from your PC to the page in your own browser. While the helper supplies the song, no audio is sent to ACRCloud. The title and artist are sent to LRCLIB to look up lyrics.
- **Uploaded files**: Audio never leaves your device. Only the song title and artist are sent to LRCLIB to look up lyrics.

### 🩺 Troubleshooting
| What you see | What to try |
| --- | --- |
| *No system audio detected* | In the share dialog, choose **Entire Screen** and tick **Share system audio**. |
| *To show lyrics, run the free Windows helper on this PC* | The helper isn't running on this PC. Click **Get the Windows helper** on the card, or turn on ACRCloud in Settings → Lyrics. |
| *Helper connected. Play a song…* | The helper works but Windows reports no song. Play something in an app that appears in Windows' media controls. |
| The helper is running but the live site doesn't use it | Check that *Use Windows media info* is on, and allow local network access for the site in your browser's site settings. In Brave, that's `brave://settings/content/localhostAccess`. |
| *Turn on ACRCloud…* | Microphone mode needs it to recognize songs: Settings → Lyrics → *Identify songs with ACRCloud*. |
| *Song not recognized — still listening…* | Make sure the music is loud enough and not a cover, remix, or live version; click **Re-identify** on the card. |
| *No lyrics found* / *Instrumental* | LRCLIB has no lyrics for that song (or it is instrumental). You can add them at [lrclib.net](https://lrclib.net). |
| Lyrics out of sync after clicking a line | Click **Re-identify** on the card to go back to the detected position. |
| Lyrics consistently early or late | Nudge with `[` / `]`, or try another lyrics version with `V`. |
| *Recognition quota reached* | The ACRCloud request quota is used up. The Windows helper and file lyrics keep working. |

---

## 🚀 Live Demo & Local Setup

### 🌐 Try It Live
Visit the live deployment on GitHub Pages:
👉 **[https://tanishq-haldiya.github.io/Live-Audio-Visualizer/](https://tanishq-haldiya.github.io/Live-Audio-Visualizer/)**

### 💻 Run Locally
The site itself needs no build tools, Node modules, or package managers.

1. **Clone the repository**:
   ```bash
   git clone https://github.com/Tanishq-Haldiya/Live-Audio-Visualizer.git
   cd Live-Audio-Visualizer
   ```

2. **Start a local HTTP server** (microphone and screen capture need `localhost` or HTTPS):
   ```bash
   python -m http.server 8080
   ```
   Or with Node: `npx serve .`

3. **Open** `http://localhost:8080` in Chrome or Edge.

Visualizations and file lyrics work right away. So does the Windows helper. On `localhost`, ACRCloud recognition (off by default) uses a local Worker at `http://127.0.0.1:8787`; to enable it, run the Worker locally as described in [`worker/README.md`](worker/README.md#local-development) (`npx wrangler dev` with your own ACRCloud keys).

### ☁️ Deploying Your Own Recognition Worker
Forks need their own Worker and ACRCloud project, because the API secret must stay server-side:

1. Create an ACRCloud *Audio & Video Recognition* project.
2. Set its host in [`worker/wrangler.toml`](worker/wrangler.toml), add your site to `ALLOWED_ORIGINS`, and run `npx wrangler deploy`.
3. Store the keys with `npx wrangler secret put ACR_ACCESS_KEY` and `npx wrangler secret put ACR_ACCESS_SECRET`.
4. Put your Worker's `/identify` URL in [`config.js`](config.js) and bump `config.js?v=` in `index.html`.

The full guide is in [`worker/README.md`](worker/README.md).

---

## 🗂️ Project Structure

| Path | Purpose |
| --- | --- |
| `index.html` | Page markup: welcome screen, canvas, now-playing card, lyrics, dock, settings drawer. |
| `app.js` | `AudioVisualizer`: audio sources, Web Audio graph, rendering loop, visualizations, UI wiring. |
| `lyrics.js` | LRC parser, LRCLIB lookup, scrollable lyrics, now-playing card, lyric settings. |
| `nowplaying.js` | Reads the song and position from the optional Windows helper. |
| `helpersetup.js` | The *Get the Windows helper* dialog: download, steps, connection check. |
| `helper/` | The optional Windows helper (PowerShell, nothing to install). |
| `recognizer.js` | Rolling audio capture, WAV clip encoding, recognition scheduling, song-position tracking. |
| `capture-worklet.js` | AudioWorklet that streams mono audio to `recognizer.js`. |
| `tags.js` | Dependency-free reader for ID3, FLAC, and Ogg/Opus tags. |
| `config.js` | Recognition Worker URL (live site vs. `localhost`), helper URL, and which song sources are on by default. |
| `style.css` | Styles for the welcome screen and player UI. |
| `worker/` | Cloudflare Worker that signs ACRCloud requests and keeps the secret off the client. |

---

## 🛠️ Built With

- **HTML5 Canvas 2D Context**: High-performance raster operations and GPU-accelerated blits.
- **Web Audio API**: `AudioContext`, `AnalyserNode`, `GainNode`, `MediaStreamAudioSourceNode`, `AudioWorklet`, `getFloatTimeDomainData`, and `getByteFrequencyData`.
- **Vanilla JavaScript (ES6+)**: Zero runtime dependencies, class-based modules.
- **Cloudflare Workers**: Serverless proxy for song recognition.
- **Modern CSS3**: CSS custom properties, glassmorphism backdrop blur, responsive layouts, and smooth transitions.

## 🙏 Credits

- Synced lyrics by [LRCLIB](https://lrclib.net), a free and open lyrics database built by its community.
- Song recognition by [ACRCloud](https://www.acrcloud.com).
