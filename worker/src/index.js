// Cloudflare Worker: song-recognition proxy for Live Audio Visualizer.
// Takes a short WAV clip from the browser, signs a request to ACRCloud's identify API
// with the secret key (which never reaches the browser), and returns a trimmed match.
//
// Secrets (wrangler secret put ...): ACR_ACCESS_KEY, ACR_ACCESS_SECRET
// Vars (wrangler.toml):              ACR_HOST, ALLOWED_ORIGINS
// Optional binding:                  RATE_LIMITER (Workers Rate Limiting)

const MAX_BYTES = 1_000_000;     // ~30 s of 16 kHz mono 16-bit WAV; the app sends ~10 s (~320 KB)
const MIN_INTERVAL_MS = 4000;    // best-effort per-IP spacing (per isolate)

const lastSeen = new Map();

function json(body, status, headers) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers }
    });
}

function corsHeaders(origin) {
    return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        'Vary': 'Origin'
    };
}

async function hmacSha1Base64(secret, message) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
    let bin = '';
    for (const b of sig) bin += String.fromCharCode(b);
    return btoa(bin);
}

function isWav(bytes) {
    const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
    return bytes.length > 44 && tag(0) === 'RIFF' && tag(8) === 'WAVE';
}

function rateLimitedInMemory(ip) {
    const now = Date.now();
    const prev = lastSeen.get(ip) || 0;
    if (now - prev < MIN_INTERVAL_MS) return true;
    lastSeen.set(ip, now);
    if (lastSeen.size > 5000) lastSeen.clear();
    return false;
}

function trimMatch(music) {
    if (!Array.isArray(music) || !music.length) return null;
    const m = [...music].sort((a, b) => (b.score || 0) - (a.score || 0))[0];
    return {
        acrid: m.acrid,
        title: m.title,
        artists: (m.artists || []).map((a) => a.name).filter(Boolean),
        album: m.album && m.album.name,
        duration_ms: m.duration_ms,
        play_offset_ms: m.play_offset_ms,
        sample_begin_time_offset_ms: m.sample_begin_time_offset_ms,
        sample_end_time_offset_ms: m.sample_end_time_offset_ms,
        db_begin_time_offset_ms: m.db_begin_time_offset_ms,
        db_end_time_offset_ms: m.db_end_time_offset_ms,
        score: m.score
    };
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin') || '';
        const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
        const originOk = allowed.includes(origin);
        const cors = originOk ? corsHeaders(origin) : {};

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: originOk ? 204 : 403, headers: cors });
        }
        if (url.pathname !== '/identify') return json({ code: -1, msg: 'Not found' }, 404, cors);
        if (request.method !== 'POST') return json({ code: -1, msg: 'Method not allowed' }, 405, cors);
        if (!originOk) return json({ code: -1, msg: 'Origin not allowed' }, 403, cors);
        if (!env.ACR_HOST || !env.ACR_ACCESS_KEY || !env.ACR_ACCESS_SECRET) {
            return json({ code: -1, msg: 'Server not configured' }, 500, cors);
        }

        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        if (env.RATE_LIMITER) {
            const { success } = await env.RATE_LIMITER.limit({ key: ip });
            if (!success) return json({ code: 3015, msg: 'Rate limited' }, 429, cors);
        } else if (rateLimitedInMemory(ip)) {
            return json({ code: 3015, msg: 'Rate limited' }, 429, cors);
        }

        const declared = parseInt(request.headers.get('Content-Length') || '0', 10);
        if (declared > MAX_BYTES) return json({ code: -1, msg: 'Clip too large' }, 413, cors);
        const body = new Uint8Array(await request.arrayBuffer());
        if (body.length > MAX_BYTES) return json({ code: -1, msg: 'Clip too large' }, 413, cors);
        if (!isWav(body)) return json({ code: -1, msg: 'Expected a WAV clip' }, 400, cors);

        const timestamp = Math.floor(Date.now() / 1000).toString();
        const stringToSign = ['POST', '/v1/identify', env.ACR_ACCESS_KEY, 'audio', '1', timestamp].join('\n');
        const signature = await hmacSha1Base64(env.ACR_ACCESS_SECRET, stringToSign);

        const form = new FormData();
        form.append('sample', new Blob([body], { type: 'audio/wav' }), 'clip.wav');
        form.append('sample_bytes', String(body.length));
        form.append('access_key', env.ACR_ACCESS_KEY);
        form.append('data_type', 'audio');
        form.append('signature_version', '1');
        form.append('signature', signature);
        form.append('timestamp', timestamp);

        let data;
        try {
            const res = await fetch(`https://${env.ACR_HOST}/v1/identify`, { method: 'POST', body: form });
            data = await res.json();
        } catch (err) {
            return json({ code: -1, msg: 'Recognition service unreachable' }, 502, cors);
        }

        const code = data && data.status ? data.status.code : -1;
        const msg = data && data.status ? data.status.msg : 'Bad response';
        if (code !== 0) {
            // Don't leak key/signature problems in detail to clients; log them for the owner
            if (code === 3001 || code === 3014) console.error('ACRCloud auth error', code, msg);
            return json({ code, msg }, 200, cors);
        }
        const match = trimMatch(data.metadata && data.metadata.music);
        if (match) {
            // Visible in `wrangler dev` / `wrangler tail`; useful for calibrating lyric sync
            console.log(`match "${match.title}" by ${match.artists.join(', ')} | clipBytes=${body.length} play_offset=${match.play_offset_ms} ` +
                `sample=${match.sample_begin_time_offset_ms}-${match.sample_end_time_offset_ms} db=${match.db_begin_time_offset_ms}-${match.db_end_time_offset_ms} score=${match.score}`);
        }
        return json(match ? { code: 0, msg: 'Success', match } : { code: 1001, msg: 'No result' }, 200, cors);
    }
};
