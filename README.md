# GOB — Grab Our Bytes

<img src="assets/GOB.png" width="96" height="96" alt="GOB blue doodle goblin on matte black">

A free download manager for Dropbox and public Google Drive links, on Windows and macOS. Fast, resumable, and it never asks you to sign in. Website: <https://motionsamm-lgtm.github.io/dropbox-downloader/>

## Download GOB

| Your computer | Download |
| --- | --- |
| Windows 64-bit | [GOB-Setup.exe](https://github.com/motionsamm-lgtm/dropbox-downloader/releases/latest/download/GOB-Setup.exe) |
| Mac with an M-series chip | [GOB for Apple Silicon](https://github.com/motionsamm-lgtm/dropbox-downloader/releases/latest/download/GOB-Mac-Apple-Silicon.zip) |
| Mac with an Intel processor | [GOB for Intel](https://github.com/motionsamm-lgtm/dropbox-downloader/releases/latest/download/GOB-Mac-Intel.zip) |

[All releases and notes](https://github.com/motionsamm-lgtm/dropbox-downloader/releases)

Windows: run **GOB-Setup.exe**; GOB opens when it's done (and appears in Start as **GOB**). A portable ZIP is on the release page too. Mac: unzip, move **GOB.app** to Applications, and the first time right-click → Open (the app is not notarized). macOS 12 or newer.

## Use

Paste (or drag in) a Dropbox or public Google Drive file or folder link, pick a save folder and press **Start download**. GOB detects the provider and whether it's a file or folder. Folders are listed completely first, then downloaded file by file into the original structure — or, with **One ZIP**, into a single verified ZIP.

- **Pause / Resume** keep progress; closing GOB keeps it too, and downloads continue next time.
- **Brutal speed** uses more connections; GOB eases off automatically if a server pushes back, then speeds up again.
- **Google Drive:** links must be shared as "Anyone with the link". If Google rate-limits, Drive downloads wait with a countdown and continue by themselves. Very popular files can hit Google's download quota; GOB marks them "Quota (retry later)".
- **Remove** keeps files; **Delete downloaded files** moves only files GOB downloaded to the Recycle Bin / Trash.

## Updates

GOB checks GitHub Releases when it opens and every hour. **Update GOB** (in Settings) appears when a new version is ready and works once no download is running. Every update is checked against its SHA-256 before installing. GOB 1.2.4 can update itself to 2.0 the same way.

## Project layout

| Folder | Contents |
| --- | --- |
| [app](app/) | GOB 2.0: Electron app — `main/` (window, IPC, updater), `main/engine/` (aria2 transfer engine, Dropbox and Drive), `renderer/` (retro UI), `test/` |
| [docs](docs/) | Landing page (GitHub Pages), release notes, 2.0 plan, decisions, progress and test report |
| [legacy](legacy/) | GOB 1.x PowerShell/Swift sources, kept for reference (not built) |
| [assets](assets/) | GOB icon |

Developing: `cd app && npm ci && npm run fetch-aria2 && npm test && npm start`. Releases are built by `.github/workflows/gob-release.yml`, which publishes only after every test passes.
