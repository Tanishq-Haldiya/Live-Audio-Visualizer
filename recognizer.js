// Song recognition for live sources (PC audio / microphone).
// Keeps a rolling buffer of recent audio, periodically sends a short WAV clip to the
// recognition proxy (see worker/), and tracks the song position between checks.

class SongRecognizer {
    constructor({ onMatch, onStatus, onPause } = {}) {
        this.onMatch = onMatch || (() => {});
        this.onStatus = onStatus || (() => {});
        this.onPause = onPause || (() => {});

        this.CLIP_SEC = 10;          // clip length sent for recognition
        this.MIN_CLIP_SEC = 6;       // minimum continuous audio before trying
        this.RING_SEC = 15;
        this.SILENCE_RMS = 0.003;    // ~ -50 dBFS
        this.SILENCE_PAUSE_SEC = 3;  // silence this long = playback paused / song gap
        this.RECHECK_SEC = 30;       // re-identify while a song is playing (song change + drift)
        this.TARGET_RATE = 16000;

        this.ctx = null;
        this.node = null;
        this.sink = null;
        this.timer = null;
        this.inFlight = null;
        this.loadedContexts = new WeakSet();
        this.reset();
    }

    get endpoint() {
        let override = null;
        try { override = localStorage.getItem('lav.recognizeEndpoint'); } catch (e) { /* ignore */ }
        return override || (window.LAV_CONFIG && window.LAV_CONFIG.recognizeEndpoint) || '';
    }

    reset() {
        this.ring = null;
        this.writePos = 0;
        this.filled = 0;
        this.lastChunkTime = 0;
        this.lastLoudTime = 0;
        this.loudRunStart = null;
        this.paused = false;
        this.pauseStart = 0;
        this.anchor = null;      // { pos, ctxTime }
        this.current = null;     // { acrid, title, artist, album, duration }
        this.nextAttemptAt = 0;
        this.failures = 0;
    }

    async attach(audioContext, sourceNode) {
        this.detach();
        this.reset();
        this.ctx = audioContext;
        this.ring = new Float32Array(Math.ceil(audioContext.sampleRate * this.RING_SEC));

        if (!this.endpoint) {
            this.onStatus('Song recognition is not configured (see worker/README.md)', 'error');
            return;
        }

        try {
            if (audioContext.audioWorklet) {
                if (!this.loadedContexts.has(audioContext)) {
                    await audioContext.audioWorklet.addModule('capture-worklet.js?v=1');
                    this.loadedContexts.add(audioContext);
                }
                if (this.ctx !== audioContext) return; // detached while loading
                this.node = new AudioWorkletNode(audioContext, 'lav-capture', {
                    numberOfInputs: 1,
                    numberOfOutputs: 0,
                    channelCount: 2,
                    channelCountMode: 'explicit'
                });
                this.node.port.onmessage = (e) => this.push(e.data);
            } else {
                // Legacy fallback: ScriptProcessor must reach the destination to run, so route through a muted gain
                this.node = audioContext.createScriptProcessor(4096, 2, 1);
                this.sink = audioContext.createGain();
                this.sink.gain.value = 0;
                this.node.onaudioprocess = (e) => {
                    const l = e.inputBuffer.getChannelData(0);
                    const r = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : null;
                    const mono = new Float32Array(l.length);
                    for (let i = 0; i < l.length; i++) mono[i] = r ? (l[i] + r[i]) * 0.5 : l[i];
                    this.push(mono);
                };
                this.node.connect(this.sink);
                this.sink.connect(audioContext.destination);
            }
            sourceNode.connect(this.node);
        } catch (err) {
            console.error('Could not start audio capture for recognition:', err);
            this.onStatus('Song recognition unavailable in this browser', 'error');
            return;
        }

        this.onStatus('Listening…', 'listening');
        this.timer = setInterval(() => this.tick(), 500);
    }

    detach() {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        if (this.inFlight) this.inFlight.abort();
        this.inFlight = null;
        if (this.node) {
            try { this.node.disconnect(); } catch (e) { /* ignore */ }
            if (this.node.port) this.node.port.onmessage = null;
            this.node.onaudioprocess = null;
        }
        if (this.sink) {
            try { this.sink.disconnect(); } catch (e) { /* ignore */ }
        }
        this.node = null;
        this.sink = null;
        this.ctx = null;
    }

    push(chunk) {
        if (!this.ctx || !this.ring) return;
        const now = this.ctx.currentTime;
        let sum = 0;
        for (let i = 0; i < chunk.length; i++) {
            const v = chunk[i];
            sum += v * v;
            this.ring[this.writePos] = v;
            this.writePos = (this.writePos + 1) % this.ring.length;
        }
        this.filled = Math.min(this.ring.length, this.filled + chunk.length);
        this.lastChunkTime = now;

        const rms = Math.sqrt(sum / chunk.length);
        if (rms > this.SILENCE_RMS) {
            this.lastLoudTime = now;
            if (this.loudRunStart === null) this.loudRunStart = now - chunk.length / this.ctx.sampleRate;
        }
    }

    // Current song position in seconds, or null if unknown
    getPosition() {
        if (!this.anchor || !this.ctx) return null;
        const t = this.paused ? this.pauseStart : this.ctx.currentTime;
        return this.anchor.pos + (t - this.anchor.ctxTime);
    }

    identifyNow() {
        if (!this.ctx) return;
        if (!this.endpoint) {
            this.onStatus('Song recognition is not configured (see worker/README.md)', 'error');
            return;
        }
        this.failures = 0;
        this.nextAttemptAt = 0;
        this.tick(true);
    }

    tick(manual = false) {
        if (!this.ctx) return;
        const now = this.ctx.currentTime;

        // Silence → treat as pause / gap between songs
        const silentFor = now - this.lastLoudTime;
        if (!this.paused && this.lastLoudTime && silentFor > this.SILENCE_PAUSE_SEC) {
            this.paused = true;
            this.pauseStart = this.lastLoudTime;
            this.loudRunStart = null;
            this.onPause(true);
            if (!this.current) this.onStatus('Waiting for audio…', 'paused');
        } else if (this.paused && silentFor < 0.5) {
            // Resumed: assume playback continued where it stopped, then confirm soon
            this.paused = false;
            if (this.anchor) this.anchor.ctxTime += (now - this.pauseStart);
            this.onPause(false);
            this.nextAttemptAt = Math.min(this.nextAttemptAt, now + this.MIN_CLIP_SEC + 1);
            if (!this.current) this.onStatus('Listening…', 'listening');
        }

        // Song should have ended → look for the next one once enough new audio is in
        if (this.current && this.current.duration && !this.paused) {
            const pos = this.getPosition();
            if (pos !== null && pos > this.current.duration + 1 && this.nextAttemptAt > now + this.CLIP_SEC + 1) {
                this.nextAttemptAt = now + this.CLIP_SEC + 1;
            }
        }

        if (this.inFlight || this.paused) return;
        if (!manual && now < this.nextAttemptAt) return;
        const runLen = this.loudRunStart === null ? 0 : now - this.loudRunStart;
        const available = this.filled / this.ctx.sampleRate;
        const minLen = manual ? 3 : this.MIN_CLIP_SEC;
        if (runLen < minLen || available < minLen) {
            if (manual) this.onStatus('Need a few seconds of audio first…', 'listening');
            return;
        }
        this.identify(Math.min(this.CLIP_SEC, runLen, available));
    }

    extractClip(seconds) {
        const sr = this.ctx.sampleRate;
        const n = Math.min(this.filled, Math.floor(seconds * sr));
        const out = new Float32Array(n);
        let start = (this.writePos - n + this.ring.length) % this.ring.length;
        for (let i = 0; i < n; i++) {
            out[i] = this.ring[start];
            start = (start + 1) % this.ring.length;
        }
        return out;
    }

    static downsample(samples, fromRate, toRate) {
        if (toRate >= fromRate) return samples;
        const ratio = fromRate / toRate;
        const len = Math.floor(samples.length / ratio);
        const out = new Float32Array(len);
        for (let i = 0; i < len; i++) {
            const s = Math.floor(i * ratio);
            const e = Math.min(samples.length, Math.floor((i + 1) * ratio));
            let sum = 0;
            for (let j = s; j < e; j++) sum += samples[j];
            out[i] = sum / Math.max(1, e - s);
        }
        return out;
    }

    static encodeWav(samples, rate) {
        const buffer = new ArrayBuffer(44 + samples.length * 2);
        const v = new DataView(buffer);
        const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
        str(0, 'RIFF');
        v.setUint32(4, 36 + samples.length * 2, true);
        str(8, 'WAVE');
        str(12, 'fmt ');
        v.setUint32(16, 16, true);
        v.setUint16(20, 1, true);          // PCM
        v.setUint16(22, 1, true);          // mono
        v.setUint32(24, rate, true);
        v.setUint32(28, rate * 2, true);
        v.setUint16(32, 2, true);
        v.setUint16(34, 16, true);
        str(36, 'data');
        v.setUint32(40, samples.length * 2, true);
        let o = 44;
        for (let i = 0; i < samples.length; i++, o += 2) {
            const s = Math.max(-1, Math.min(1, samples[i]));
            v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        }
        return new Blob([buffer], { type: 'audio/wav' });
    }

    async identify(seconds) {
        const ctx = this.ctx;
        const clip = this.extractClip(seconds);
        const clipEndCtx = this.lastChunkTime;
        const clipMs = (clip.length / ctx.sampleRate) * 1000;
        const wav = SongRecognizer.encodeWav(
            SongRecognizer.downsample(clip, ctx.sampleRate, this.TARGET_RATE),
            Math.min(this.TARGET_RATE, ctx.sampleRate)
        );

        const controller = new AbortController();
        this.inFlight = controller;
        const timeout = setTimeout(() => controller.abort(), 15000);
        if (!this.current) this.onStatus('Identifying song…', 'identifying');

        let data = null;
        try {
            const res = await fetch(this.endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'audio/wav' },
                body: wav,
                signal: controller.signal
            });
            data = await res.json().catch(() => null);
            if (!data) data = { code: res.status === 429 ? 3015 : -1, msg: `HTTP ${res.status}` };
        } catch (err) {
            data = { code: -1, msg: err.name === 'AbortError' ? 'timeout' : err.message };
        } finally {
            clearTimeout(timeout);
            if (this.inFlight === controller) this.inFlight = null;
        }
        if (this.ctx !== ctx) return; // detached meanwhile
        this.handleResult(data, clipMs, clipEndCtx);
    }

    handleResult(data, clipMs, clipEndCtx) {
        const now = this.ctx.currentTime;
        const code = data && typeof data.code === 'number' ? data.code : -1;

        if (code === 0 && data.match) {
            const m = data.match;
            // Song position at the end of the clip. Prefer the matched-region offsets; fall back to play_offset_ms.
            let posMs = m.play_offset_ms;
            if (typeof m.db_end_time_offset_ms === 'number' && typeof m.sample_end_time_offset_ms === 'number') {
                posMs = m.db_end_time_offset_ms + (clipMs - m.sample_end_time_offset_ms);
            }
            console.debug('[recognizer] match', m.title, {
                derivedMs: posMs, play_offset_ms: m.play_offset_ms, clipMs,
                sample_end: m.sample_end_time_offset_ms, db_end: m.db_end_time_offset_ms, score: m.score
            });

            const track = {
                acrid: m.acrid,
                title: m.title,
                artist: (m.artists || []).join(', '),
                album: m.album || '',
                duration: m.duration_ms ? m.duration_ms / 1000 : null
            };
            const newAnchor = { pos: posMs / 1000, ctxTime: clipEndCtx };
            const sameSong = this.current && this.current.acrid === track.acrid;

            if (sameSong) {
                // Only re-anchor if drift is noticeable, to avoid jitter
                const predicted = this.getPosition();
                if (predicted === null || Math.abs(predicted - (newAnchor.pos + (now - clipEndCtx))) > 0.35) {
                    this.anchor = newAnchor;
                }
            } else {
                this.current = track;
                this.anchor = newAnchor;
                this.onMatch(track);
            }
            this.failures = 0;

            let next = this.RECHECK_SEC;
            if (track.duration) {
                const remaining = track.duration - this.getPosition();
                if (remaining > 0 && remaining < next) next = remaining + this.CLIP_SEC + 1;
            }
            this.nextAttemptAt = now + next;
            return;
        }

        if (code === 1001) {
            this.failures++;
            const delays = [8, 12, 20, 45];
            this.nextAttemptAt = now + delays[Math.min(this.failures - 1, delays.length - 1)];
            if (!this.current || this.failures >= 2) {
                // Lost the song (or never found it): stop showing stale lyrics after repeated misses
                if (this.current && this.failures >= 2) {
                    this.current = null;
                    this.anchor = null;
                    this.onMatch(null);
                }
                this.onStatus('Song not recognized — still listening…', 'missing');
            }
            return;
        }

        if (code === 3003 || code === 3015) {
            this.nextAttemptAt = now + (code === 3003 ? 600 : 60);
            this.onStatus(code === 3003 ? 'Recognition quota reached — try later' : 'Recognition busy — retrying soon', 'error');
            return;
        }

        console.warn('[recognizer] error', data);
        this.failures++;
        this.nextAttemptAt = now + 30;
        if (!this.current) this.onStatus('Recognition service unavailable — retrying', 'error');
    }
}
