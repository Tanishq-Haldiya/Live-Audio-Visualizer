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
    const CACHE_KEY = 'lav.lyricsCache.v2';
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
        const seen = new Map(); // id -> { rec, score }, for alternative synced versions
        const consider = (rec) => {
            if (!rec) return;
            const s = score(rec, track);
            if (!seen.has(rec.id)) seen.set(rec.id, { rec, score: s });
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

        // Always run the first search so alternative versions are known; later ones only if still needed
        for (const [i, q] of queries.entries()) {
            if (i > 0 && done()) break;
            const results = await getJson(`${API}/search?${new URLSearchParams(q)}`, signal);
            (results || []).slice(0, 20).forEach(consider);
        }

        // Reject weak matches (wrong song) rather than showing wrong lyrics
        const result = bestScore >= 40 ? toResult(best) : { kind: 'none' };
        if (result.kind === 'synced') {
            // Other plausible synced versions (different edits/timings), best first, distinct lyrics text
            const texts = new Set([best.syncedLyrics]);
            const alts = [...seen.values()]
                .filter((x) => x.rec.syncedLyrics && x.score >= 100 && x.rec !== best)
                .sort((a, b) => b.score - a.score)
                .filter((x) => !texts.has(x.rec.syncedLyrics) && texts.add(x.rec.syncedLyrics))
                .slice(0, 3)
                .map((x) => toResult(x.rec));
            result.versions = [toResult(best), ...alts];
        }
        cache[key] = { t: Date.now(), r: result };
        saveCache(cache);
        return result;
    }

    return { find, cleanTitle, primaryArtist };
})();

// Owns the lyrics overlay, the now-playing card, and the Lyrics settings tab.
class LyricsController {
    constructor() {
        this.settingsKey = 'lav.lyricsSettings.v1';
        const saved = this.loadSettings();
        this.enabled = saved.enabled !== false;
        // Song sources saved before `sources: 2` were mostly the old defaults, not choices: start over
        const config = window.LAV_CONFIG || {};
        const sources = saved.sources === 2 ? saved : {};
        this.autoIdentify = typeof sources.autoIdentify === 'boolean' ? sources.autoIdentify : !!config.useAcrcloudByDefault;
        this.useHelper = typeof sources.useHelper === 'boolean' ? sources.useHelper : !!config.useHelperByDefault;
        this.offsets = Object.assign({ file: 0, system: 0, mic: 0 }, saved.offsets || {});
        this.style = Object.assign({
            size: 1,            // font scale
            backdrop: false,
            highlight: 'white', // 'white' | 'palette'
            focus: false        // dim the visualizer while lyrics show
        }, saved.style || {});

        this.sourceType = 'none';
        this.track = null;
        this.lines = [];
        this.versions = [];
        this.versionIndex = 0;
        this.kind = 'idle';
        this.clock = null;
        this.currentIndex = -2;
        this.abort = null;
        this.statusText = '';
        this.state = 'idle';
        this.paused = false;
        this.lastProgressText = '';
        this.onIdentifyRequest = null;
        this.onAutoIdentifyChange = null;
        this.onUseHelperChange = null;
        this.onSeek = null;             // (seconds) => void; a lyric line was clicked
        this.lineEls = [];
        this.currentEl = null;
        this.followPausedUntil = 0;     // while the user scrolls, auto-follow pauses until this time

        const $ = (id) => document.getElementById(id);
        this.el = {
            container: $('visualizerContainer'),
            overlay: $('lyricsOverlay'),
            scroller: $('lyricsScroller'),
            list: $('lyricsList'),
            resync: $('lyricsResync'),
            enabled: $('lyricsEnabled'),
            dockToggle: $('dockLyrics'),
            autoIdentify: $('autoIdentify'),
            useHelper: $('useHelper'),
            offsetValue: $('lyricsOffsetValue'),
            earlier: $('lyricsEarlier'),
            later: $('lyricsLater'),
            size: $('lyricsSize'),
            sizeValue: $('lyricsSizeValue'),
            backdrop: $('lyricsBackdrop'),
            highlight: $('lyricsHighlight'),
            focus: $('lyricsFocus'),
            np: $('nowPlaying'),
            npState: $('npState'),
            npChip: $('npChip'),
            npTitle: $('npTitle'),
            npArtist: $('npArtist'),
            npNote: $('npNote'),
            npProgress: $('npProgress'),
            npElapsed: $('npElapsed'),
            npDuration: $('npDuration'),
            npFill: $('npBarFill'),
            npVersion: $('npVersion'),
            identifyNow: $('identifyNow'),
            getHelper: $('getHelper')
        };

        this.bindControls();
        this.applyStyle();
        this.render();
    }

    loadSettings() {
        try { return JSON.parse(localStorage.getItem(this.settingsKey)) || {}; } catch (e) { return {}; }
    }

    // Whether the current live source has any way to find out the song
    get canIdentify() {
        return this.autoIdentify || (this.useHelper && this.sourceType === 'system');
    }

    saveSettings() {
        try {
            localStorage.setItem(this.settingsKey, JSON.stringify({
                enabled: this.enabled, autoIdentify: this.autoIdentify, useHelper: this.useHelper, sources: 2, offsets: this.offsets, style: this.style
            }));
        } catch (e) { /* ignore */ }
    }

    bindControls() {
        const e = this.el;
        if (e.enabled) e.enabled.addEventListener('change', () => this.setEnabled(e.enabled.checked));
        if (e.dockToggle) e.dockToggle.addEventListener('click', () => this.setEnabled(!this.enabled));
        if (e.autoIdentify) {
            e.autoIdentify.checked = this.autoIdentify;
            e.autoIdentify.addEventListener('change', () => this.setAutoIdentify(e.autoIdentify.checked));
        }
        if (e.useHelper) {
            e.useHelper.checked = this.useHelper;
            e.useHelper.addEventListener('change', () => this.setUseHelper(e.useHelper.checked));
        }
        if (e.earlier) e.earlier.addEventListener('click', () => this.nudge(-0.25));
        if (e.later) e.later.addEventListener('click', () => this.nudge(0.25));
        if (e.identifyNow) e.identifyNow.addEventListener('click', () => this.onIdentifyRequest && this.onIdentifyRequest());
        if (e.npVersion) e.npVersion.addEventListener('click', () => this.cycleVersion());

        // Style controls
        if (e.size) {
            e.size.value = this.style.size;
            e.size.addEventListener('input', () => this.setStyle({ size: parseFloat(e.size.value) }));
        }
        if (e.backdrop) e.backdrop.addEventListener('change', () => this.setStyle({ backdrop: e.backdrop.checked }));
        if (e.highlight) e.highlight.addEventListener('change', () => this.setStyle({ highlight: e.highlight.checked ? 'palette' : 'white' }));
        if (e.focus) e.focus.addEventListener('change', () => this.setStyle({ focus: e.focus.checked }));

        // Scrollable lyrics: user scrolling pauses auto-follow for a few seconds
        if (e.scroller) {
            const pauseFollow = () => {
                if (this.kind !== 'synced') return; // unsynced lyrics have nothing to follow
                this.followPausedUntil = performance.now() + 4000;
                if (e.resync) e.resync.classList.remove('hidden');
            };
            e.scroller.addEventListener('wheel', pauseFollow, { passive: true });
            e.scroller.addEventListener('touchmove', pauseFollow, { passive: true });
            e.scroller.addEventListener('keydown', (ev) => {
                if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(ev.key)) pauseFollow();
            });
            e.list.addEventListener('click', (ev) => {
                const lineEl = ev.target.closest('.lyric');
                if (!lineEl || !this.onSeek || this.sourceType === 'none' || this.kind !== 'synced') return;
                const line = this.lines[parseInt(lineEl.dataset.i, 10)];
                if (!line) return;
                this.onSeek(line.time + (this.offsets[this.sourceType] || 0) + 0.02);
                this.resumeFollow();
            });
            window.addEventListener('resize', () => {
                this.updatePadding();
                if (this.kind === 'synced') this.scrollToIndex(this.currentIndex, false);
            });
        }
        if (e.resync) e.resync.addEventListener('click', () => this.resumeFollow());

        window.addEventListener('keydown', (ev) => {
            const tag = (ev.target && ev.target.tagName) || '';
            if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || ev.ctrlKey || ev.metaKey || ev.altKey) return;
            if (ev.key === '[') this.nudge(-0.25);
            else if (ev.key === ']') this.nudge(0.25);
            else if (ev.key === 'l' || ev.key === 'L') this.setEnabled(!this.enabled);
            else if (ev.key === 'v' || ev.key === 'V') this.cycleVersion();
        });
    }

    setAutoIdentify(on) {
        if (on === this.autoIdentify) return;
        this.autoIdentify = on;
        if (this.el.autoIdentify) this.el.autoIdentify.checked = on;
        this.saveSettings();
        if (this.onAutoIdentifyChange) this.onAutoIdentifyChange(on);
    }

    setUseHelper(on) {
        if (on === this.useHelper) return;
        this.useHelper = on;
        if (this.el.useHelper) this.el.useHelper.checked = on;
        this.saveSettings();
        if (this.onUseHelperChange) this.onUseHelperChange(on);
    }

    // The Windows helper didn't answer: offer to set it up on the card
    setHelperMissing(missing) {
        this.helperMissing = missing;
        this.renderCard();
    }

    setEnabled(on) {
        this.enabled = on;
        this.saveSettings();
        this.render();
    }

    setStyle(patch) {
        Object.assign(this.style, patch);
        this.saveSettings();
        this.applyStyle();
    }

    applyStyle() {
        const e = this.el;
        const st = this.style;
        if (e.overlay) {
            e.overlay.style.setProperty('--lyrics-scale', st.size);
            e.overlay.classList.toggle('lyrics-overlay--backdrop', st.backdrop);
            e.overlay.classList.toggle('lyrics-overlay--palette', st.highlight === 'palette');
        }
        if (e.size) e.size.value = st.size;
        if (e.sizeValue) e.sizeValue.textContent = `${Math.round(st.size * 100)}%`;
        // Text size changes line heights: re-centre the current line
        requestAnimationFrame(() => {
            this.updatePadding();
            if (this.kind === 'synced') this.scrollToIndex(this.currentIndex, false);
        });
        if (e.backdrop) e.backdrop.checked = st.backdrop;
        if (e.highlight) e.highlight.checked = st.highlight === 'palette';
        if (e.focus) e.focus.checked = st.focus;
        this.renderFocus();
    }

    // Highlight colours follow the visualizer palette: pick its two brightest colours
    setPalette(colors) {
        if (!this.el.overlay || !colors || !colors.length) return;
        const lum = (hex) => {
            const n = parseInt(hex.slice(1), 16);
            return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
        };
        const sorted = [...colors].sort((a, b) => lum(b) - lum(a));
        this.el.overlay.style.setProperty('--hl-a', sorted[0]);
        this.el.overlay.style.setProperty('--hl-b', sorted[Math.min(1, sorted.length - 1)]);
        if (this.el.np) {
            this.el.np.style.setProperty('--np-a', sorted[0]);
            this.el.np.style.setProperty('--np-b', sorted[Math.min(2, sorted.length - 1)]);
        }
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
        if (this.el.overlay) this.el.overlay.classList.toggle('lyrics-overlay--seekable', type !== 'none');
        this.renderOffset();
        this.render();
    }

    // state: idle | listening | identifying | paused | missing | error | found
    setStatus(text, state) {
        this.statusText = text || '';
        if (state) this.state = state;
        this.renderCard();
    }

    // Shows a status before any track is known (e.g. "Listening…")
    setWaiting(text, state = 'listening') {
        if (this.track) {
            // Keep showing the current song; only surface problems
            if (state === 'error') this.setStatus(text, this.state);
            return;
        }
        this.kind = text ? 'waiting' : 'idle';
        this.setStatus(text, text ? state : 'idle');
        this.render();
    }

    setClock(fn) {
        this.clock = fn;
        this.currentIndex = -2;
    }

    setPaused(p) {
        this.paused = p;
        if (this.el.overlay) this.el.overlay.classList.toggle('lyrics-overlay--paused', p);
        this.renderCard();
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
        this.versions = [];
        this.versionIndex = 0;
        this.kind = 'loading';
        this.currentIndex = -2;
        this.state = 'found';
        this.setStatus('Finding lyrics…');
        this.render();

        try {
            const result = await LyricsService.find(track, signal);
            if (signal.aborted) return;
            this.kind = result.kind;
            if (result.kind === 'synced') {
                this.versions = result.versions && result.versions.length ? result.versions : [result];
                this.lines = LrcParser.parse(this.versions[0].lrc);
                this.buildList();
                this.setStatus('');
            } else if (result.kind === 'instrumental') {
                this.setStatus('Instrumental');
            } else if (result.kind === 'plain') {
                // No timestamps: show the whole text as a list the user scrolls through
                this.lines = LyricsController.parsePlain(result.plain);
                this.buildList();
                this.setStatus('Unsynced lyrics · scroll to read');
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
        this.render();
    }

    // Switch to the next alternative synced version (different edit / timing)
    cycleVersion() {
        if (this.versions.length < 2) return;
        this.versionIndex = (this.versionIndex + 1) % this.versions.length;
        this.lines = LrcParser.parse(this.versions[this.versionIndex].lrc);
        this.buildList();
        this.renderCard();
    }

    // Plain lyrics -> lines without times; blank lines (stanza breaks) collapse to one break
    static parsePlain(text) {
        const out = [];
        for (const raw of String(text || '').split(/\r?\n/)) {
            const t = raw.trim();
            if (t) out.push({ time: null, text: t });
            else if (out.length && out[out.length - 1].text) out.push({ time: null, text: '', isBreak: true });
        }
        while (out.length && !out[out.length - 1].text) out.pop();
        return out;
    }

    // Renders every lyric line into the scrollable list
    buildList() {
        const list = this.el.list;
        if (!list) return;
        list.textContent = '';
        if (this.el.overlay) this.el.overlay.classList.toggle('lyrics-overlay--plain', this.kind === 'plain');
        this.lineEls = this.lines.map((line, i) => {
            const div = document.createElement('div');
            div.className = line.isBreak ? 'lyric lyric--break' : (line.text ? 'lyric' : 'lyric lyric--gap');
            div.textContent = line.isBreak ? '' : (line.text || '♪');
            div.dataset.i = String(i);
            list.appendChild(div);
            return div;
        });
        this.currentEl = null;
        this.currentIndex = -2;
        this.followPausedUntil = 0;
        if (this.el.resync) this.el.resync.classList.add('hidden');
        requestAnimationFrame(() => {
            this.updatePadding();
            this.scrollToIndex(0, false);
        });
    }

    // Lets the first and last lines scroll to the vertical centre
    updatePadding() {
        const { scroller, list } = this.el;
        if (!scroller || !list) return;
        // Synced lines scroll to the centre; unsynced text starts near the top of the fade
        const top = Math.round(scroller.clientHeight * (this.kind === 'plain' ? 0.2 : 0.5));
        list.style.paddingTop = `${top}px`;
        list.style.paddingBottom = `${Math.round(scroller.clientHeight / 2)}px`;
    }

    scrollToIndex(i, smooth = true) {
        const scroller = this.el.scroller;
        const el = this.lineEls[Math.max(0, i)];
        if (!scroller || !el) return;
        const top = el.offsetTop + el.offsetHeight / 2 - scroller.clientHeight / 2;
        scroller.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
    }

    isFollowing() {
        return performance.now() >= this.followPausedUntil;
    }

    resumeFollow() {
        this.followPausedUntil = 0;
        if (this.el.resync) this.el.resync.classList.add('hidden');
        if (this.kind === 'synced') this.scrollToIndex(this.currentIndex);
    }

    clear() {
        if (this.abort) this.abort.abort();
        this.abort = null;
        this.track = null;
        this.lines = [];
        this.versions = [];
        this.versionIndex = 0;
        this.kind = 'idle';
        this.clock = null;
        this.paused = false;
        this.currentIndex = -2;
        this.statusText = '';
        this.state = 'idle';
        if (this.el.overlay) this.el.overlay.classList.remove('lyrics-overlay--paused');
        this.buildList();
        this.render();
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
        if (!this.clock) return;
        const pos = this.clock();
        if (pos == null || !isFinite(pos)) return;
        this.renderProgress(pos);

        if (!this.enabled || this.kind !== 'synced' || !this.lines.length) return;
        if (this.followPausedUntil && this.isFollowing()) this.resumeFollow();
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
        if (this.currentEl) this.currentEl.style.setProperty('--p', `${(progress * 100).toFixed(1)}%`);
    }

    static formatTime(sec) {
        if (sec == null || !isFinite(sec) || sec < 0) sec = 0;
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${m}:${s < 10 ? '0' : ''}${s}`;
    }

    renderProgress(pos) {
        const e = this.el;
        const dur = this.track && this.track.duration;
        if (!e.npProgress || !dur) return;
        const p = Math.max(0, Math.min(1, pos / dur));
        e.npFill.style.transform = `scaleX(${p.toFixed(4)})`;
        const text = LyricsController.formatTime(Math.min(pos, dur));
        if (text !== this.lastProgressText) {
            this.lastProgressText = text;
            e.npElapsed.textContent = text;
        }
    }

    renderLines(idx) {
        if (this.currentEl) this.currentEl.style.removeProperty('--p');
        this.lineEls.forEach((el, i) => {
            const d = Math.abs(i - idx);
            el.classList.toggle('is-current', i === idx);
            el.classList.toggle('is-near', d === 1);
            el.classList.toggle('is-past', i < idx);
        });
        this.currentEl = this.lineEls[idx] || null;
        if (this.isFollowing()) this.scrollToIndex(idx);
    }

    showsLines() {
        return this.enabled && (this.kind === 'synced' || this.kind === 'plain') && this.lines.length > 0;
    }

    renderFocus() {
        if (this.el.container) {
            this.el.container.classList.toggle('lyrics-focus', this.style.focus && this.showsLines());
        }
    }

    render() {
        const e = this.el;
        if (e.enabled) e.enabled.checked = this.enabled;
        if (e.dockToggle) e.dockToggle.setAttribute('aria-pressed', String(this.enabled));

        if (e.overlay) {
            const show = this.showsLines();
            const wasHidden = e.overlay.classList.contains('hidden');
            e.overlay.classList.toggle('hidden', !show);
            if (show && wasHidden) {
                // Layout only exists once visible: size the padding, then jump to the current line
                requestAnimationFrame(() => {
                    this.updatePadding();
                    this.scrollToIndex(this.currentIndex, false);
                });
            }
            this.currentIndex = -2;
        }
        this.renderFocus();
        this.renderCard();
    }

    renderCard() {
        const e = this.el;
        if (!e.np) return;
        const live = this.sourceType === 'system' || this.sourceType === 'mic';
        const visible = this.sourceType !== 'none';
        e.np.classList.toggle('hidden', !visible);
        if (e.identifyNow) e.identifyNow.classList.toggle('hidden', !live || !this.canIdentify);
        if (e.getHelper) {
            const offer = this.helperMissing && this.useHelper && this.sourceType === 'system' && !this.track;
            e.getHelper.classList.toggle('hidden', !offer);
        }
        if (!visible) return;

        const sourceLabel = { system: 'PC audio', mic: 'Microphone', file: 'Audio file' }[this.sourceType] || '';
        let state = this.track ? 'found' : (this.state || 'listening');
        if (this.paused) state = 'paused';
        const stateLabel = {
            found: this.sourceType === 'file' ? '' : 'Recognized',
            listening: 'Listening',
            identifying: 'Identifying',
            paused: 'Paused',
            missing: 'Not recognized',
            error: 'Unavailable',
            idle: sourceLabel
        }[state] || sourceLabel;

        e.np.dataset.state = state;
        e.npState.textContent = `${sourceLabel}${stateLabel && stateLabel !== sourceLabel ? ' · ' + stateLabel : ''}`;

        if (this.track) {
            e.npTitle.textContent = this.track.title;
            e.npArtist.textContent = this.track.artist || '';
            e.npNote.textContent = this.statusText;
        } else {
            e.npTitle.textContent = live && this.canIdentify ? 'Waiting for a song' : sourceLabel;
            e.npArtist.textContent = this.statusText || (live && !this.canIdentify ? 'Song recognition is off' : '');
            e.npNote.textContent = '';
        }

        const dur = this.track && this.track.duration;
        e.npProgress.classList.toggle('hidden', !dur);
        if (dur) e.npDuration.textContent = LyricsController.formatTime(dur);
        else this.lastProgressText = '';

        const versions = this.versions.length;
        e.npVersion.classList.toggle('hidden', versions < 2);
        if (versions >= 2) e.npVersion.textContent = `Lyrics version ${this.versionIndex + 1}/${versions}`;
    }
}
