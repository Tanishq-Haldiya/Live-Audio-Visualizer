// Minimal, dependency-free audio tag reader.
// Supports ID3v2.2/2.3/2.4 and ID3v1 (MP3), FLAC Vorbis comments, and Ogg Vorbis/Opus comments.
// Falls back to parsing "Artist - Title" from the filename.
const AudioTags = (() => {
    const HEAD_BYTES = 512 * 1024;

    function decodeText(bytes, encoding) {
        try {
            switch (encoding) {
                case 0: return new TextDecoder('iso-8859-1').decode(bytes);
                case 1: return new TextDecoder('utf-16').decode(bytes);   // BOM-detected
                case 2: return new TextDecoder('utf-16be').decode(bytes);
                default: return new TextDecoder('utf-8').decode(bytes);
            }
        } catch (e) {
            return '';
        }
    }

    function clean(str) {
        // ID3 text frames may be NUL-terminated or hold several NUL-separated values; keep the first
        return (str || '').split('\u0000')[0].trim();
    }

    function synchsafe(b, o) {
        return (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];
    }

    function readId3v2(b) {
        if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null; // "ID3"
        const version = b[3];
        const flags = b[5];
        const tagSize = synchsafe(b, 6);
        const end = Math.min(b.length, 10 + tagSize);
        let pos = 10;

        // Skip extended header
        if (flags & 0x40) {
            const extSize = version === 4 ? synchsafe(b, pos) : ((b[pos] << 24) | (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3]) + 4;
            pos += extSize;
        }

        const ids = version === 2
            ? { title: 'TT2', artist: 'TP1', album: 'TAL' }
            : { title: 'TIT2', artist: 'TPE1', album: 'TALB' };
        const idLen = version === 2 ? 3 : 4;
        const headerLen = version === 2 ? 6 : 10;
        const out = {};

        while (pos + headerLen <= end) {
            const id = String.fromCharCode(...b.subarray(pos, pos + idLen));
            if (!/^[A-Z0-9]+$/.test(id)) break; // padding reached
            let size;
            if (version === 2) {
                size = (b[pos + 3] << 16) | (b[pos + 4] << 8) | b[pos + 5];
            } else if (version === 4) {
                size = synchsafe(b, pos + 4);
            } else {
                size = ((b[pos + 4] << 24) | (b[pos + 5] << 16) | (b[pos + 6] << 8) | b[pos + 7]) >>> 0;
            }
            const dataStart = pos + headerLen;
            if (size <= 0 || dataStart + size > end) break;

            for (const key of Object.keys(ids)) {
                if (id === ids[key] && !out[key]) {
                    const enc = b[dataStart];
                    out[key] = clean(decodeText(b.subarray(dataStart + 1, dataStart + size), enc));
                }
            }
            pos = dataStart + size;
        }
        return (out.title || out.artist) ? out : null;
    }

    function readId3v1(tail) {
        if (tail.length < 128) return null;
        const t = tail.subarray(tail.length - 128);
        if (t[0] !== 0x54 || t[1] !== 0x41 || t[2] !== 0x47) return null; // "TAG"
        const str = (s, e) => clean(new TextDecoder('iso-8859-1').decode(t.subarray(s, e)));
        const out = { title: str(3, 33), artist: str(33, 63), album: str(63, 93) };
        return (out.title || out.artist) ? out : null;
    }

    // Parses a Vorbis comment block (used by FLAC, Ogg Vorbis, and Opus) starting at `pos`
    function readVorbisComments(b, pos) {
        const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
        const u32 = (p) => view.getUint32(p, true);
        if (pos + 4 > b.length) return null;
        const vendorLen = u32(pos);
        pos += 4 + vendorLen;
        if (pos + 4 > b.length) return null;
        const count = u32(pos);
        pos += 4;
        const out = {};
        const utf8 = new TextDecoder('utf-8');
        for (let i = 0; i < count && pos + 4 <= b.length; i++) {
            const len = u32(pos);
            pos += 4;
            if (pos + len > b.length) break;
            const entry = utf8.decode(b.subarray(pos, pos + len));
            pos += len;
            const eq = entry.indexOf('=');
            if (eq < 0) continue;
            const key = entry.slice(0, eq).toUpperCase();
            const val = entry.slice(eq + 1).trim();
            if (key === 'TITLE' && !out.title) out.title = val;
            if (key === 'ARTIST' && !out.artist) out.artist = val;
            if (key === 'ALBUM' && !out.album) out.album = val;
        }
        return (out.title || out.artist) ? out : null;
    }

    function readFlac(b) {
        if (b[0] !== 0x66 || b[1] !== 0x4C || b[2] !== 0x61 || b[3] !== 0x43) return null; // "fLaC"
        let pos = 4;
        while (pos + 4 <= b.length) {
            const header = b[pos];
            const isLast = header & 0x80;
            const type = header & 0x7f;
            const len = (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3];
            pos += 4;
            if (type === 4) return readVorbisComments(b, pos);
            pos += len;
            if (isLast) break;
        }
        return null;
    }

    function indexOfBytes(b, pattern, from = 0) {
        outer: for (let i = from; i <= b.length - pattern.length; i++) {
            for (let j = 0; j < pattern.length; j++) {
                if (b[i + j] !== pattern[j]) continue outer;
            }
            return i;
        }
        return -1;
    }

    function readOgg(b) {
        if (b[0] !== 0x4F || b[1] !== 0x67 || b[2] !== 0x67 || b[3] !== 0x53) return null; // "OggS"
        const vorbis = indexOfBytes(b, [0x03, 0x76, 0x6F, 0x72, 0x62, 0x69, 0x73]); // "\x03vorbis"
        if (vorbis >= 0) return readVorbisComments(b, vorbis + 7);
        const opus = indexOfBytes(b, [0x4F, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73]); // "OpusTags"
        if (opus >= 0) return readVorbisComments(b, opus + 8);
        return null;
    }

    // "01. Artist - Title (Official Audio).mp3" -> { artist, title }
    function fromFilename(name) {
        let base = (name || '').replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
        base = base.replace(/^\d{1,3}\s*[.\-)]?\s+/, ''); // leading track number
        const parts = base.split(/\s+[-–—]\s+/);
        if (parts.length >= 2) {
            return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim(), fromFilename: true };
        }
        return base ? { title: base, artist: '', fromFilename: true } : null;
    }

    async function read(file) {
        try {
            const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
            let tags = readId3v2(head) || readFlac(head) || readOgg(head);
            if (!tags && file.size > 128) {
                const tail = new Uint8Array(await file.slice(file.size - 128).arrayBuffer());
                tags = readId3v1(tail);
            }
            if (tags && tags.title) {
                // Tag present but missing artist: try to borrow it from the filename
                if (!tags.artist) {
                    const fn = fromFilename(file.name);
                    if (fn && fn.artist) tags.artist = fn.artist;
                }
                return tags;
            }
        } catch (e) {
            console.warn('Tag read failed:', e);
        }
        return fromFilename(file.name);
    }

    return { read, fromFilename };
})();
