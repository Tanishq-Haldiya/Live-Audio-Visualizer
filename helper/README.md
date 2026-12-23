# Windows now-playing helper

Optional. Lets the visualizer read the song, position and play state from Windows' media controls instead of identifying the audio with ACRCloud. Lyrics follow jumps and song changes in about a second, songs ACRCloud doesn't know still work, and no recognition requests are used.

Needs Windows 10 or 11. There is nothing to install.

## Use

1. Double-click `start-helper.cmd` and keep its window open. It prints each song it sees.
2. Open the visualizer and click **Capture PC Audio**.
3. On the public site, also turn on **Settings > Lyrics > Use Windows media info**, and allow access to your local network or device if the browser asks. On `localhost` it is on by default.

To start it with Windows, press `Win+R`, enter `shell:startup`, and put a shortcut to `start-helper.cmd` in that folder.

If the helper isn't running, or your player doesn't appear in Windows' media controls, the app uses song recognition as before.

## Privacy and access

- It only reads media information. It doesn't control playback, and it doesn't store or send anything.
- It answers only this PC, and only pages from the addresses in `$AllowedOrigins` in `now-playing.ps1`. If you host the visualizer somewhere else, add that address there.

## Troubleshooting

| Problem | Try |
|---|---|
| Card still says *Listening* | Open http://localhost:8788/now. `"active":false` means Windows sees no player. |
| *Could not start on port 8788* | The helper is already running in another window. |
| Right song, no lyrics | The player reports an unusual title (common on YouTube), or LRCLIB doesn't have the song. |
| Lyrics slightly early or late | Click the line you hear, or use `[` and `]`. **Re-identify** undoes a clicked line. |
