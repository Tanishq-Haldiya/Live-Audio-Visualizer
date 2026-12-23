// Site configuration.
// recognizeEndpoint: URL of the deployed song-recognition Worker (see worker/README.md),
// e.g. 'https://lav-recognize.<your-subdomain>.workers.dev/identify'.
// Set to '' to turn off song recognition; uploaded-file lyrics still work.
// For local testing you can override it without editing this file:
//   localStorage.setItem('lav.recognizeEndpoint', 'http://localhost:8787/identify')
// When served from localhost, the local `wrangler dev` Worker (port 8787) is used automatically.
const LAV_IS_LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
window.LAV_CONFIG = {
    recognizeEndpoint: LAV_IS_LOCAL
        ? 'http://127.0.0.1:8787/identify'
        : 'https://lav-recognize.tanishq-haldiya.workers.dev/identify',
    // Optional Windows helper that reports the playing song and position (see helper/)
    helperUrl: 'http://localhost:8788/now',
    // Off by default on the public site: visitors don't have the helper, and browsers may ask
    // permission before a website can reach a program on the same computer
    useHelperByDefault: LAV_IS_LOCAL
};
