# Windows now-playing helper

Optional. Lets the visualizer read the song, position and play state from Windows' media controls instead of identifying the audio with ACRCloud. Lyrics follow jumps and song changes in about a second, songs ACRCloud doesn't know still work, and no recognition requests are used.

Needs Windows 10 or 11. There is nothing to install.

## Use

1. If you downloaded a ZIP, extract it first (right-click > **Extract All**). It doesn't work from inside the ZIP.
2. Double-click `start-helper.cmd` and keep its window open. It prints each song it sees.
3. Open the visualizer and click **Capture PC Audio**.
4. If the browser asks to let the site reach your local network or device, allow it.

The setting behind this is **Settings > Lyrics > Use Windows media info**. It is on by default on Windows.

To start it with Windows, press `Win+R`, enter `shell:startup`, and put a shortcut to `start-helper.cmd` in that folder.

If the helper isn't running, or your player doesn't appear in Windows' media controls, the card says so and offers **Get the Windows helper**, which also checks the connection. To have ACRCloud identify the audio in that case, turn on **Settings > Lyrics > Identify songs with ACRCloud**. It is off by default.

## Privacy and access

- It only reads media information. It doesn't control playback, and it doesn't store or send anything.
- It answers only this PC, and only pages from the addresses in `$AllowedOrigins` in `now-playing.ps1`. If you host the visualizer somewhere else, add that address there.

## Troubleshooting

| Problem | Try |
|---|---|
| Card says *run the free Windows helper* or *Play a song* | Open http://localhost:8788/now. `"active":false` means Windows sees no player. |
| That page shows your song, but the site doesn't | Allow local network access for the site in the browser's site settings (Brave: `brave://settings/content/localhostAccess`), then reload. |
| *Could not start on port 8788* | The helper is already running in another window. |
| Right song, no lyrics | The player reports an unusual title (common on YouTube), or LRCLIB doesn't have the song. |
| Lyrics slightly early or late | Click the line you hear, or use `[` and `]`. **Re-identify** undoes a clicked line. |
