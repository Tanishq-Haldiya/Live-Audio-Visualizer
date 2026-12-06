# Live Audio Visualizer 🎵⚡

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-brightgreen?style=for-the-badge&logo=github)](https://tanishq-haldiya.github.io/Live-Audio-Visualizer/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge)](LICENSE)
[![Vanilla JS](https://img.shields.io/badge/Vanilla-JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![HTML5 Canvas](https://img.shields.io/badge/HTML5-Canvas-E34F26?style=for-the-badge&logo=html5&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API)
[![Web Audio API](https://img.shields.io/badge/Web%20Audio-API-teal?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)

A high-performance, real-time web audio visualizer built with vanilla JavaScript, HTML5 Canvas, and the Web Audio API.

Experience audio visualization with **internal PC audio loopback (Spotify, YouTube, games)**, live studio microphone input, 32-bit floating-point oscilloscopic waveform rendering, dynamic spectrum tracking, and an immersive auto-fading interface.

🌐 **Live Website**: [https://tanishq-haldiya.github.io/Live-Audio-Visualizer/](https://tanishq-haldiya.github.io/Live-Audio-Visualizer/)

---

## ✨ Features

### 🎧 Triple Audio Source Engine
- **Direct PC Audio Capture**: Stream internal desktop audio (Spotify, YouTube, browser media, games, media players) directly into the visualizer using Web Audio loopback. Pure digital stereo quality with zero microphone feedback or room noise.
- **Studio Microphone**: Raw, studio-quality microphone capture bypassing telephony voice compression filters, with 0 Hz electrical DC offset suppression.
- **Local File Upload**: Upload local MP3, WAV, or OGG tracks with simultaneous speaker playback and real-time audio analysis.

### 📊 5 Real-Time Visualization Modes
1. **Frequency Bars**: Symmetrical frequency bars extending evenly above and below a subtle center horizon line with continuous multi-color gradients.
2. **Circular Spectrum**: Radial frequency visualization radiating outward from a glowing 360° circular baseline.
3. **Smooth Waveform**: 32-bit floating-point time-domain oscilloscopic wave with $C^1$-continuous midpoint quadratic spline interpolation, soft-knee hyperbolic tangent (`Math.tanh`) limiting, and a dual-pass CRT laser phosphor glow.
4. **Spectrogram**: Hardware-accelerated waterfall spectrogram streaming continuous top-scanline frequency history at a locked 60 FPS.
5. **Reactive Particles**: Floating particle physics field with dynamic velocity impulses triggered by real-time bass kicks, mids, and treble hits.

### 🎤 Automatic Song Detection & Timed Lyrics
- **Synced, scrollable lyrics**: A centred column of every line. The current line is highlighted with a karaoke-style fill and kept in the middle of the screen, and lines fade out towards the edges. Scroll with the wheel, touch or arrow keys to browse; auto-follow resumes after a few seconds or via **Back to current line**. For uploaded files, clicking a line jumps the song there. Lyrics come from [LRCLIB](https://lrclib.net), a free, open lyrics database.
- **Uploaded files**: The song is read from the file's tags (ID3 for MP3, Vorbis comments for FLAC/OGG/Opus) or from an `Artist - Title` filename. Sync is exact because the position comes from the player itself. No audio leaves your device.
- **PC audio & microphone**: A ~10 s clip is identified with [ACRCloud](https://www.acrcloud.com) through a small Cloudflare Worker proxy (see [`worker/`](worker/README.md)). The app re-checks every ~30 s to follow song changes and correct drift, and pauses the lyrics while the audio is silent.
- **Timing controls**: Nudge lyrics ±0.25 s with `[` / `]` (saved separately for each audio source), toggle them with `L`, switch to another timed version of the lyrics with `V`, or click **Re-identify** on the now-playing card.
- **Lyrics styling**: Text size, a readability backdrop, a highlight coloured from the active palette, and a focus mode that dims the visualizer while lyrics show.

### 🧠 Intelligent Audio Processing & Dynamic Scaling
- **Dynamic Audio Stream Cutoff Tracking**: Streaming platforms (YouTube, Spotify) and lossy codecs (Opus, AAC, MP3) cap audio above ~15.5 kHz – 16 kHz. In PC Audio mode, the visualizer dynamically detects the active high-frequency ceiling of the audio stream and stretches bars to 100% of the canvas width, eliminating trailing dead bars.
- **Microphone Full-Spectrum Mode**: Retains the complete uncropped $0\text{ Hz} \to 24\text{ kHz}$ acoustic spectrum when microphone input is active.
- **32-Bit Float Audio Resolution**: Eliminates 8-bit integer quantization steps and staircasing in the waveform visualization.

### 🎛️ Player Interface
- **Floating dock**: One slim bar at the bottom for the audio source (PC audio, microphone, file, stop), the five visualization modes, the lyrics toggle, fullscreen, and settings. On phones it wraps into two rows.
- **Now-playing card**: Song title and artist, recognition state (Listening / Identifying / Recognized), a progress bar through the song, and quick actions for lyrics versions and re-identifying.
- **Settings drawer**: Tabs for Visuals, Audio, and Lyrics, plus a keyboard-shortcut reference.
- **Keyboard shortcuts**: `1`–`5` modes, `L` lyrics, `[` / `]` lyrics timing, `V` lyrics version, `F` fullscreen, `S` settings, `Esc` close.

### 👻 Cinematic Auto-Fade UI
- **Cursor Inactivity Fade**: Sit back and enjoy the show — after 2.5 seconds of cursor inactivity, the dock and mouse cursor fade away and the now-playing card dims.
- **Instant Wake-Up**: Moving the mouse, clicking, or pressing any key immediately restores the controls and cursor.
- **Interaction Guard**: The UI automatically stays visible whenever hovering over or adjusting settings in the controls drawer.

### 🎨 Customizable Settings
- **Color Palettes**: Rainbow, Rainbow Gradient, Sunset Gradient, Cyberpunk Neon, Ocean, Fire, and Purple themes.
- **Sensitivity Slider**: Dynamic gain scaling from `0.1x` to `10.0x`.
- **FFT Size**: Selectable frequency resolution (`128`, `256`, `512`, `1024`, `2048` bins).
- **Temporal Smoothing**: Adjustable smoothing time constant (`0.0` to `0.9`).

---

## 🚀 Live Demo & Local Setup

### 🌐 Try It Live
Visit the live deployment hosted directly on GitHub Pages:
👉 **[https://tanishq-haldiya.github.io/Live-Audio-Visualizer/](https://tanishq-haldiya.github.io/Live-Audio-Visualizer/)**

### 💻 Run Locally
No build tools, Node modules, or package managers required!

1. **Clone the repository**:
   ```bash
   git clone https://github.com/Tanishq-Haldiya/Live-Audio-Visualizer.git
   cd Live-Audio-Visualizer
   ```

2. **Start a local HTTP server**:
   Using Python:
   ```bash
   python -m http.server 8080
   ```
   Or using Node (`npx`):
   ```bash
   npx serve .
   ```

3. **Open in your browser**:
   Navigate to `http://localhost:8080` in Chrome, Edge, Firefox, or Safari.

---

## 🎧 How to Use

### Capturing Internal PC Audio (Spotify, YouTube, Games)
1. Click **"Capture PC Audio"** on the welcome screen, or the monitor icon in the dock.
2. In the browser share dialog:
   - Select the **"Entire Screen"** tab.
   - Check the **"Share system audio"** box at the bottom.
   - Click **Share**.
3. Play music or videos from any desktop app — the visualizer will instantly react to your computer's internal digital audio!

### Using Your Microphone
1. Click **"Start with Microphone"**.
2. Grant microphone permissions when prompted by your browser.

### Showing Lyrics
- **Files**: Upload a tagged MP3/FLAC/OGG, or a file named like `Artist - Title.mp3`. Lyrics appear automatically.
- **PC audio / mic**: Leave **Auto-identify songs** on in *Settings → Lyrics*. After ~6 s of music, the song is identified and the lyrics show up. This needs the recognition Worker to be deployed and its URL set in [`config.js`](config.js) ([setup guide](worker/README.md)).
- **Privacy**: In PC audio and microphone mode, short audio clips are sent to ACRCloud to identify the song. Turn off *Auto-identify songs* to prevent this.

### Uploading an Audio File
1. Click the file icon in the dock.
2. Select any local `.mp3`, `.wav`, or `.ogg` file (a sample `test_tone.wav` is included in the repository).

---

## 🛠️ Built With

- **HTML5 Canvas 2D Context**: High-performance raster operations and GPU-accelerated blits.
- **Web Audio API**: `AudioContext`, `AnalyserNode`, `GainNode`, `MediaStreamAudioSourceNode`, `getFloatTimeDomainData`, and `getByteFrequencyData`.
- **Vanilla JavaScript (ES6+)**: Zero runtime dependencies, clean class-based modular architecture.
- **LRCLIB API**: Free, open synced-lyrics database (LRC format).
- **ACRCloud + Cloudflare Workers**: Audio fingerprint recognition behind a small serverless proxy that keeps the API secret off the client.
- **Modern CSS3**: CSS custom properties, glassmorphism backdrop blur, responsive layouts, and smooth transition keyframes.

---

## 📄 License

This project is open-source and available under the [MIT License](LICENSE).
