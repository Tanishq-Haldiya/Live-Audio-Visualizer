// Timed lyrics: LRC parsing, LRCLIB lookup, and the on-screen lyrics overlay.
// Source-agnostic: callers provide the track metadata (setTrack) and a clock (setClock)
// that returns the current song position in seconds.

const LrcParser = {
    // Returns [{ time, text }] sorted by time (seconds). Handles multiple timestamps per line and [offset:].
    parse(lrc) {
        const lines = [];
        let offsetMs = 0;
        const stamp = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

        for (const raw of (lrc || '').split(/\r?\n/)) {
            const offsetTag = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
            if (offsetTag) {
                offsetMs = parseInt(offsetTag[1], 10) || 0;
                continue;
            }
            const times = [];
            let m;
            stamp.lastIndex = 0;
            let lastEnd = 0;
            while ((m = stamp.exec(raw)) !== null) {
                if (m.index !== lastEnd) break; // timestamps must be leading
                const frac = m[3] ? parseInt(m[3], 10) / Math.pow(10, m[3].length) : 0;
                times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
                lastEnd = stamp.lastIndex;
            }
            if (!times.length) continue;
            const text = raw.slice(lastEnd).trim();
            for (const t of times) lines.push({ time: t, text });
        }

        // In LRC, a positive offset makes lyrics appear sooner
        const shift = offsetMs / 1000;
        for (const l of lines) l.time = Math.max(0, l.time - shift);
        lines.sort((a, b) => a.time - b.time);
        return lines;
    }
};

const LyricsService = (() => {
    const API = 'https://lrclib.net/api';
    const CACHE_KEY = 'lav.lyricsCache.v1';
    const CACHE_MAX = 40;

    const norm = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

    // "Song (feat. X) - Remastered 2011 [Official Video]" -> "Song"
    function cleanTitle(t) {
        return (t || '')
            .replace(/\s*[(\[][^)\]]*[)\]]/g, '')
            .replace(/\s+[-–—]\s+.*$/, '')
            .replace(/\s+(feat\.?|ft\.?|featuring)\s.*$/i, '')
            .trim();
    }

    function primaryArtist(a) {
        return (a || '').split(/\s*(?:,|&|;|\/|\bfeat\.?|\bft\.?|\bx\b|\band\b)\s*/i)[0].trim();
    }

    function loadCache() {
        try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch (e) { return {}; }
    }

    function saveCache(cache) {
        const keys = Object.keys(cache);
        if (keys.length > CACHE_MAX) {
            keys.sort((a, b) => cache[a].t - cache[b].t);
            for (const k of keys.slice(0, keys.length - CACHE_MAX)) delete cache[k];
        }
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) { /* quota: ignore */ }
    }

    const sleep = (ms, signal) => new Promise((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
    });

    async function getJson(url, signal, attempt = 0) {
        const res = await fetch(url, { signal });
        if (res.status === 404) return null;
        if (res.status === 429 && attempt < 2) {
            // Rate limited: honour Retry-After (capped) and try again
            const ra = parseFloat(res.headers.get('retry-after'));
            await sleep(Math.min(8000, (isFinite(ra) ? ra : 2) * 1000 + attempt * 1000), signal);
            return getJson(url, signal, attempt + 1);
        }
        if (!res.ok) throw new Error(`LRCLIB HTTP ${res.status}`);
        return res.json();
    }

    function score(rec, track) {
        let s = 0;
        if (rec.syncedLyrics) s += 100;
        else if (rec.plainLyrics) s += 10;
        if (rec.instrumental) s += 5;
        if (track.duration && rec.duration) {
            const d = Math.abs(rec.duration - track.duration);
            s += d <= 2 ? 50 : d <= 5 ? 20 : d > 15 ? -120 : 0;
        }
        const rt = norm(rec.trackName), tt = norm(cleanTitle(track.title)) || norm(track.title);
        if (rt === tt) s += 40;
        else if (tt && (rt.includes(tt) || tt.includes(rt))) s += 20;
        else s -= 60;
        const ra = norm(rec.artistName), ta = norm(primaryArtist(track.artist));
        if (ta) {
            if (ra === ta || ra.includes(ta) || ta.includes(ra)) s += 30;
            else s -= 30;
        }
        return s;
    }

    function toResult(rec) {
        if (!rec) return { kind: 'none' };
        const base = { trackName: rec.trackName, artistName: rec.artistName, duration: rec.duration };
        if (rec.syncedLyrics) return { ...base, kind: 'synced', lrc: rec.syncedLyrics };
        if (rec.instrumental) return { ...base, kind: 'instrumental' };
        if (rec.plainLyrics) return { ...base, kind: 'plain', plain: rec.plainLyrics };
        return { kind: 'none' };
    }

    // track: { title, artist, album?, duration? (seconds) }
    async function find(track, signal) {
        const key = `${norm(track.artist)}|${norm(track.title)}|${track.duration ? Math.round(track.duration) : ''}`;
        const cache = loadCache();
        if (cache[key]) return cache[key].r;

        let best = null;
        let bestScore = -Infinity;
        const consider = (rec) => {
            if (!rec) return;
            const s = score(rec, track);
            if (s > bestScore) { best = rec; bestScore = s; }
        };
        const done = () => best && best.syncedLyrics && bestScore >= 100;

        // 1. Exact lookup (LRCLIB matches duration within ±2 s)
        if (track.artist && track.title) {
            const p = new URLSearchParams({ artist_name: track.artist, track_name: track.title });
            if (track.duration) p.set('duration', String(Math.round(track.duration)));
            consider(await getJson(`${API}/get?${p}`, signal));
        }

        // 2. Searches, from most to least specific
        const queries = [];
        if (track.artist) queries.push({ track_name: track.title, artist_name: track.artist });
        const ct = cleanTitle(track.title), pa = primaryArtist(track.artist);
        if (ct && (ct !== track.title || pa !== track.artist)) {
            queries.push(pa ? { track_name: ct, artist_name: pa } : { track_name: ct });
        }
        queries.push({ q: `${pa} ${ct || track.title}`.trim() });

        for (const q of queries) {
            if (done()) break;
            const results = await getJson(`${API}/search?${new URLSearchParams(q)}`, signal);
            (results || []).slice(0, 20).forEach(consider);
        }

        // Reject weak matches (wrong song) rather than showing wrong lyrics
        const result = bestScore >= 40 ? toResult(best) : { kind: 'none' };
        cache[key] = { t: Date.now(), r: result };
        saveCache(cache);
        return result;
    }

    return { find, cleanTitle, primaryArtist };
})();

class LyricsController {
    constructor() {
        this.settingsKey = 'lav.lyricsSettings.v1';
        const saved = this.loadSettings();
        this.enabled = saved.enabled !== false;
        this.autoIdentify = saved.autoIdentify !== false;
        this.offsets = Object.assign({ file: 0, system: 0, mic: 0 }, saved.offsets || {});

        this.sourceType = 'none';
        this.track = null;
        this.lines = [];
        this.kind = 'idle';
        this.clock = null;
        this.currentIndex = -2;
        this.abort = null;
        this.statusText = '';
        this.paused = false;
        this.onIdentifyRequest = null;
        this.onAutoIdentifyChange = null;

        this.el = {
            overlay: document.getElementById('lyricsOverlay'),
            track: document.getElementById('lyricsTrack'),
            status: document.getElementById('lyricsStatus'),
            prev: document.getElementById('lyricsPrev'),
            current: document.getElementById('lyricsCurrent'),
            next: document.getElementById('lyricsNext'),
            enabled: document.getElementById('lyricsEnabled'),
            autoIdentify: document.getElementById('autoIdentify'),
            offsetValue: document.getElementById('lyricsOffsetValue'),
            earlier: document.getElementById('lyricsEarlier'),
            later: document.getElementById('lyricsLater'),
            identifyNow: document.getElementById('identifyNow'),
            panelStatus: document.getElementById('lyricsPanelStatus')
        };

        this.bindControls();
        this.render(true);
    }

    loadSettings() {
        try { return JSON.parse(localStorage.getItem(this.settingsKey)) || {}; } catch (e) { return {}; }
    }

    saveSettings() {
        try {
            localStorage.setItem(this.settingsKey, JSON.stringify({
                enabled: this.enabled, autoIdentify: this.autoIdentify, offsets: this.offsets
            }));
        } catch (e) { /* ignore */ }
    }

    bindControls() {
        const e = this.el;
        if (e.enabled) {
            e.enabled.checked = this.enabled;
            e.enabled.addEventListener('change', () => this.setEnabled(e.enabled.checked));
        }
        if (e.autoIdentify) {
            e.autoIdentify.checked = this.autoIdentify;
            e.autoIdentify.addEventListener('change', () => {
                this.autoIdentify = e.autoIdentify.checked;
                this.saveSettings();
                if (this.onAutoIdentifyChange) this.onAutoIdentifyChange(this.autoIdentify);
            });
        }
        if (e.earlier) e.earlier.addEventListener('click', () => this.nudge(-0.25));
        if (e.later) e.later.addEventListener('click', () => this.nudge(0.25));
        if (e.identifyNow) {
            e.identifyNow.addEventListener('click', () => {
                if (this.onIdentifyRequest) this.onIdentifyRequest();
            });
        }

        window.addEventListener('keydown', (ev) => {
            const tag = (ev.target && ev.target.tagName) || '';
            if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
            if (ev.key === '[') this.nudge(-0.25);
            else if (ev.key === ']') this.nudge(0.25);
            else if (ev.key === 'l' || ev.key === 'L') this.setEnabled(!this.enabled);
        });
    }

    setEnabled(on) {
        this.enabled = on;
        if (this.el.enabled) this.el.enabled.checked = on;
        this.saveSettings();
        this.render(true);
    }

    // Positive delta = lyrics appear later
    nudge(delta) {
        if (this.sourceType === 'none') return;
        const v = Math.round(((this.offsets[this.sourceType] || 0) + delta) * 100) / 100;
        this.offsets[this.sourceType] = Math.max(-10, Math.min(10, v));
        this.saveSettings();
        this.currentIndex = -2;
        this.renderOffset();
    }

    renderOffset() {
        if (!this.el.offsetValue) return;
        const v = this.offsets[this.sourceType] || 0;
        this.el.offsetValue.textContent = `${v > 0 ? '+' : ''}${v.toFixed(2)} s`;
    }

    setSource(type) {
        this.sourceType = type;
        if (this.el.identifyNow) {
            this.el.identifyNow.disabled = !(type === 'mic' || type === 'system');
        }
        this.renderOffset();
    }

    setStatus(text) {
        this.statusText = text || '';
        if (this.el.status) this.el.status.textContent = this.statusText;
        if (this.el.panelStatus) this.el.panelStatus.textContent = this.statusText || '—';
    }

    // Shows a status line (e.g. "Listening…") before any track is known
    setWaiting(text) {
        if (this.track) return;
        this.kind = text ? 'waiting' : 'idle';
        this.setStatus(text);
        this.render(true);
    }

    setClock(fn) {
        this.clock = fn;
        this.currentIndex = -2;
    }

    setPaused(p) {
        this.paused = p;
        if (this.el.overlay) this.el.overlay.classList.toggle('lyrics-overlay--paused', p);
    }

    isSameTrack(t) {
        return this.track && t &&
            LyricsService.cleanTitle(this.track.title).toLowerCase() === LyricsService.cleanTitle(t.title).toLowerCase() &&
            (this.track.artist || '').toLowerCase() === (t.artist || '').toLowerCase();
    }

    // track: { title, artist, album?, duration? }
    async setTrack(track) {
        if (this.isSameTrack(track)) return;
        if (this.abort) this.abort.abort();
        this.abort = new AbortController();
        const signal = this.abort.signal;

        this.track = track;
        this.lines = [];
        this.kind = 'loading';
        this.currentIndex = -2;
        this.setStatus('Finding lyrics…');
        this.render(true);

        try {
            const result = await LyricsService.find(track, signal);
            if (signal.aborted) return;
            this.kind = result.kind;
            if (result.kind === 'synced') {
                this.lines = LrcParser.parse(result.lrc);
                this.setStatus('');
            } else if (result.kind === 'instrumental') {
                this.setStatus('Instrumental');
            } else if (result.kind === 'plain') {
                this.setStatus('Only unsynced lyrics available');
            } else {
                this.setStatus('No lyrics found');
            }
        } catch (err) {
            if (signal.aborted) return;
            console.warn('Lyrics lookup failed:', err);
            this.kind = 'error';
            this.setStatus('Could not reach lyrics service');
        }
        this.currentIndex = -2;
        this.render(true);
    }

    clear() {
        if (this.abort) this.abort.abort();
        this.abort = null;
        this.track = null;
        this.lines = [];
        this.kind = 'idle';
        this.clock = null;
        this.paused = false;
        this.currentIndex = -2;
        this.setStatus('');
        this.render(true);
    }

    findIndex(t) {
        const lines = this.lines;
        let lo = 0, hi = lines.length - 1, ans = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (lines[mid].time <= t) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
        }
        return ans;
    }

    // Called every animation frame
    update() {
        if (!this.enabled || this.kind !== 'synced' || !this.clock || !this.lines.length) return;
        const pos = this.clock();
        if (pos == null || !isFinite(pos)) return;
        const t = pos - (this.offsets[this.sourceType] || 0);
        const idx = this.findIndex(t);

        if (idx !== this.currentIndex) {
            this.currentIndex = idx;
            this.renderLines(idx);
        }

        // Karaoke fill across the current line
        let progress = 0;
        if (idx >= 0) {
            const line = this.lines[idx];
            const next = this.lines[idx + 1];
            const gap = next ? next.time - line.time : 4;
            const est = Math.max(1.2, line.text.length * 0.075 + 0.8);
            progress = Math.max(0, Math.min(1, (t - line.time) / Math.max(0.3, Math.min(gap, est))));
        }
        if (this.el.current) this.el.current.style.setProperty('--p', `${(progress * 100).toFixed(1)}%`);
    }

    lineText(i) {
        if (i < 0 || i >= this.lines.length) return '';
        return this.lines[i].text || '♪';
    }

    renderLines(idx) {
        const e = this.el;
        if (!e.current) return;
        const plain = (i) => (i >= 0 && i < this.lines.length) ? this.lines[i].text : '';
        e.prev.textContent = plain(idx - 1);
        e.current.textContent = idx >= 0 ? this.lineText(idx) : '♪';
        e.next.textContent = plain(idx + 1);
        // Restart the entry animation
        e.current.classList.remove('lyrics-line--enter');
        void e.current.offsetWidth;
        e.current.classList.add('lyrics-line--enter');
    }

    render(force) {
        const e = this.el;
        if (!e.overlay) return;
        const visible = this.enabled && this.kind !== 'idle';
        e.overlay.classList.toggle('hidden', !visible);
        if (e.track) {
            e.track.textContent = this.track
                ? `♪ ${this.track.title}${this.track.artist ? ' — ' + this.track.artist : ''}`
                : '';
        }
        const showLines = this.kind === 'synced' && this.lines.length > 0;
        e.overlay.classList.toggle('lyrics-overlay--nolines', !showLines);
        if (!showLines) {
            e.prev.textContent = '';
            e.current.textContent = '';
            e.next.textContent = '';
        } else if (force) {
            this.currentIndex = -2;
        }
    }
}
