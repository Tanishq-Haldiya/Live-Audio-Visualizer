// Site configuration.
// recognizeEndpoint: URL of the deployed song-recognition Worker (see worker/README.md),
// e.g. 'https://lav-recognize.<your-subdomain>.workers.dev/identify'.
// Leave empty to turn off song recognition; uploaded-file lyrics still work.
// For local testing you can override it without editing this file:
//   localStorage.setItem('lav.recognizeEndpoint', 'http://localhost:8787/identify')
window.LAV_CONFIG = {
    recognizeEndpoint: ''
};
