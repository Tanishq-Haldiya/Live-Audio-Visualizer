// Reads the playing song and its position from the optional local helper (see helper/), which gets
// them from Windows' media controls. Exact, instant after jumps, and uses no recognition quota.
// Calls onTrack while a player reports a song, and onUnavailable when recognition should take over.
class NowPlayingHelper {
    constructor({ onTrack, onPause, onUnavailable, onReachable, isAudible } = {}) {
        this.onTrack = onTrack || (() => {});
        this.onPause = onPause || (() => {});
        this.onUnavailable = onUnavailable || (() => {});
        this.onReachable = onReachable || (() => {});
        this.isAudible = isAudible || (() => false);

        this.POLL_MS = 500;
        this.RETRY_MS = 15000;      // helper not running: look for it only now and then
        this.TIMEOUT_MS = 1500;
        this.OTHER_AUDIO_SEC = 5;   // player paused but sound continues: something else is playing
        this.JITTER_SEC = 0.25;     // ignore smaller differences so the lyrics don't twitch

        this.running = false;
        this.timer = null;
        this.run = 0;
        this.reachable = null;      // whether the helper answers; null until the first try
        this.reset();
        // Background tabs are throttled: catch up as soon as the page is visible again
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && this.running) this.refresh();
        });
    }

    get url() {
        return (window.LAV_CONFIG && window.LAV_CONFIG.helperUrl) || '';
    }

    reset() {
        this.active = false;        // a song from the helper is showing
        this.fallback = false;      // recognition has been told to take over
        this.key = null;
        this.pendingKey = null;
        this.anchor = null;         // { pos, at, playing }; `at` is a performance.now() time
        this.shift = 0;             // correction from clicking a line, for this song only
        this.reanchor = false;      // take the next reported position even if it's within the jitter
        this.paused = false;
        this.audibleSince = null;
        this.misses = 0;
    }

    start() {
        this.stop();
        if (!this.url) {
            this.onUnavailable();
            return;
        }
        this.running = true;
        this.poll(++this.run);
    }

    stop() {
        this.running = false;
        this.run++; // answers still on their way belong to an old run and are dropped
        clearTimeout(this.timer);
        this.reachable = null;
        this.reset();
    }

    // One look at the helper, for the setup dialog. Waits long enough to answer a permission prompt.
    async check() {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30000);
        try {
            const res = await fetch(this.url, { signal: controller.signal, cache: 'no-store' });
            return res.ok ? await res.json() : null;
        } catch (e) {
            return null;
        } finally {
            clearTimeout(timeout);
        }
    }

    refresh() {
        if (!this.running) return;
        clearTimeout(this.timer);
        this.poll(++this.run);
    }

    // Song position in seconds, or null if the player doesn't report one
    getPosition() {
        if (!this.anchor) return null;
        const elapsed = this.anchor.playing ? (performance.now() - this.anchor.at) / 1000 : 0;
        return this.anchor.pos + elapsed + this.shift;
    }

    // The user clicked the line they hear: the player's position is exact, so the lyrics are shifted
    setPosition(seconds) {
        const pos = this.getPosition();
        if (pos !== null) this.shift += seconds - pos;
    }

    // Drops any clicked-line correction and takes the player's exact position again
    resync() {
        this.shift = 0;
        this.reanchor = true;
        this.refresh();
    }

    async poll(run) {
        let data = null;
        const sent = performance.now();
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.TIMEOUT_MS);
        try {
            const res = await fetch(this.url, { signal: controller.signal, cache: 'no-store' });
            if (res.ok) data = await res.json();
        } catch (e) { /* helper not running */ }
        clearTimeout(timeout);
        if (run !== this.run) return;
        const received = performance.now();
        const answered = data !== null;
        const changed = answered !== this.reachable;
        this.reachable = answered;
        this.handle(data, (sent + received) / 2);
        if (changed) this.onReachable(answered);
        const reachable = data !== null || this.active;
        this.timer = setTimeout(() => this.poll(run), reachable ? this.POLL_MS : this.RETRY_MS);
    }

    handle(data, at) {
        const song = data && data.active ? NowPlayingHelper.cleanSong(data) : null;
        if (!song) {
            // One bad answer can be a player switching songs; two in a row means there is nothing
            if (!this.active || ++this.misses >= 2) this.giveUp();
            return;
        }
        this.misses = 0;

        if (data.playing) {
            this.audibleSince = null;
        } else {
            if (!this.isAudible()) this.audibleSince = null;
            else if (this.audibleSince === null) this.audibleSince = at;
            // A paused player says nothing about sound coming from another app
            const otherAudio = this.audibleSince !== null && at - this.audibleSince > this.OTHER_AUDIO_SEC * 1000;
            if (otherAudio || !this.active) {
                if (otherAudio || !this.isAudible()) this.giveUp();
                return;
            }
        }

        const key = JSON.stringify([song.title, song.artist, Math.round(song.duration || 0)]);
        if (key !== this.key) {
            // Title, artist and length can update a moment apart: wait until two answers agree
            if (key !== this.pendingKey) {
                this.pendingKey = key;
                return;
            }
            this.key = key;
            this.anchor = null;
            this.shift = 0;
        }
        this.pendingKey = key;

        if (typeof data.position === 'number') {
            const expected = this.anchor && this.anchor.pos + (this.anchor.playing ? (at - this.anchor.at) / 1000 : 0);
            if (!this.anchor || this.reanchor || this.anchor.playing !== data.playing || Math.abs(expected - data.position) > this.JITTER_SEC) {
                this.anchor = { pos: data.position, at, playing: data.playing };
                this.reanchor = false;
            }
        } else {
            this.anchor = null;
        }

        if (!this.active || this.announced !== key) {
            this.active = true;
            this.fallback = false;
            this.announced = key;
            this.paused = false; // onTrack shows the song as playing; corrected just below
            this.onTrack(song);
        }
        if (this.paused !== !data.playing) {
            this.paused = !data.playing;
            this.onPause(this.paused);
        }
    }

    giveUp() {
        if (this.fallback) return;
        this.reset();
        this.fallback = true;
        this.onUnavailable();
    }

    // Turns what players report into a song title and artist; null if there is no usable title.
    // YouTube often reports "Artist - Title (Official Video)" by the channel "ArtistVEVO".
    static cleanSong({ title, artist, album, duration }) {
        let t = (title || '').trim();
        let a = (artist || '').replace(/\s+-\s+Topic$/i, '').replace(/VEVO$/, '').trim();
        if (!t) return null;
        t = t.replace(/\s*[([][^)\]]*\b(official|lyrics?|lyrical|audio|video|visuali[sz]er|4k|hd)\b[^)\]]*[)\]]/gi, '')
            .replace(/\s+\|.*$/, '').trim() || t;
        const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        const parts = t.split(/\s+[-–—]\s+/);
        if (parts.length > 1) {
            const first = plain(parts[0]), who = plain(a);
            // Only split when the first part is the artist: "Song - Remastered" must stay whole
            if (!who || first === who || (first.length > 2 && (first.includes(who) || who.includes(first)))) {
                a = parts[0].trim();
                t = parts.slice(1).join(' - ').trim();
            }
        }
        return { title: t, artist: a, album: album || '', duration: duration || null };
    }
}
