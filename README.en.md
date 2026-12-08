<h1 align="center">DSH Drama Player</h1>

<p align="center"><strong>Watch a short drama while DeepSeek runs your task.</strong></p>
<p align="center">A Hongguo short-drama player for the DeepSeek Harness sidebar, with QR sign-in, fast seeking, and episode resume.</p>
<p align="center">
  <a href="README.md">简体中文</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#browse-and-play">Browse and play</a> ·
  <a href="#development">Development</a>
</p>

<p align="center">
  <img src="docs/media/player-preview.png" width="960" alt="DSH Drama Player sidebar with the Hongguo catalog, continue watching, and trending titles. Demo data shown.">
</p>

Open the player from the shortcut above the chat input while a task is running. **Playback pauses when the task succeeds.** Click the video to pick up where you left off.

## Quick start

Requires **Windows x64** and **DSH Desktop `0.2.2-rc.5`**. The repository ships the built client and Hongguo runtime, ready for local installation.

```powershell
git clone --depth 1 https://github.com/Shijx1024/dsh-drama-player.git
```

1. Open **Plugins → Add plugin** and select the `dsh-drama-player` folder.
2. Open a session's right sidebar and choose **DeepSeek娘 Player**.
3. In the Hongguo app on your phone, open **Profile → Menu → Scan**, scan the QR code, and confirm. The player opens the catalog automatically while you are signed in.

Refresh an expired QR code from the sign-in screen. To sign out, open **Hongguo account** from the catalog. On Windows, the session is stored locally at `%APPDATA%\dsh-djplayer\hongguo-account.json` by default.

## Browse and play

| What you can do | Where to find it |
| --- | --- |
| Find a drama | Open **Discover** for trending titles, new releases, and themed lists. In **Explore**, filter by live action, comics, or AI series. Search by title, check the rankings, or refresh **For you**. |
| Resume an episode | **Continue watching** shows up to three recent titles across catalog tabs. Search **Watch history** by show title, episode number, or episode name. |
| Jump ahead | Click or drag the timeline to seek. Playback settings include speed, quality, and autoplay. A quality change preserves your position, play state, and speed. |
| Switch episodes | Browse long series in episode ranges or swipe vertically on a touchscreen. With autoplay enabled, the player prepares the next episode when enough of the current one is buffered. |

Playback pauses when you return to the catalog, close the sidebar, or switch tabs. If playback is interrupted, the player tries to recover from the latest valid position.

### Keyboard shortcuts

Focus the video first.

| Key | Action |
| --- | --- |
| <kbd>Space</kbd> | Play or pause |
| <kbd>←</kbd> / <kbd>→</kbd> | Seek back or forward 5 seconds |
| <kbd>M</kbd> | Toggle mute |
| <kbd>F</kbd> | Toggle fullscreen |

## Development

Use Node.js 22 or newer. Run these commands from the repository root.

```powershell
npm ci
npm test
npm run build
npm run check:build
```

Commit the updated `dist/` with client changes. `npm run build -- --debug` adds a local video picker below the catalog after DSH restarts. The console records source resolution, first-frame timing, and next-episode preload hits under `[DJPlayer playback]`. Run `npm run build` again before committing.

See the Chinese README for the bundled Java runtime, upstream source notes, and source layout. [Runtime and source notes](README.md#开发与维护)

## License and credits

- The project code uses PolyForm Noncommercial 1.0.0. Playback controls and icons adapt HGhub `1d6cc47`. Gestures, timing, and next-episode preparation reference HGhub `9a2585e`. [Code license](LICENSE)
- The sign-in artwork is licensed under CC BY-NC-SA 4.0. [Artwork credits](ARTWORK.md)
- hls.js is licensed under Apache-2.0. [Bundled license](dist/LICENSE-hls.js.txt)

If it makes the wait for your agent a little better, consider giving the project a **star**.
