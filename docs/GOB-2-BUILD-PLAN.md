# GOB 2.0 — Build plan for Claude Code

You are taking over GOB ("Grab Our Bytes"), a free desktop download manager for Dropbox and Google Drive share links, used by the owner (Sam, a video editor) and his team at Dominate Media. The current app (1.2.4) was built with ChatGPT. It works well for Dropbox but its Google Drive support fails every time, its speed tuning is self-defeating, and its interface looks amateur. Your job is to ship **GOB 2.0**: one cross-platform app with a polished retro interface, a working no-sign-in Google Drive downloader, and better speed, **without breaking anything that works for Dropbox today**.

Work through every phase below **end to end without stopping to ask questions**. When a decision is not covered here, make the most reasonable choice, write it down in `docs/GOB-2-DECISIONS.md` with one line of reasoning, and keep going. The only reasons to stop and ask Sam are listed under "Stop conditions" at the bottom.

---

## 1. What exists today (read this before touching code)

Repo: `motionsamm-lgtm/dropbox-downloader` (public). Main branch = GOB 1.2.4. Branch `gob-2-landing-page` adds `docs/index.html` (landing page) and this plan.

| Part | Where | Notes |
| --- | --- | --- |
| Windows app | `windows/` | PowerShell. `Dropbox-Downloader-GUI.ps1` (1,650-line WinForms GUI), `Dropbox-Downloader.ps1` (transfer worker), `Download-Folder.ps1`, `Download-GoogleDrive.ps1`, `Download-Reliability.ps1`, `Download-History.ps1`, `GOB-Update.ps1`, `Launcher.cs` (native EXE host), `GOB-Setup.iss` (Inno Setup installer). |
| Mac app | `mac/` | `Sources/main.swift` (native WebKit host) + Node backend: `backend.mjs`, `engine.mjs` (1,059 lines, the transfer engine), `google-drive.mjs`, `dropbox-folder.mjs`, `updates.mjs`, `interface.html`. Tests in `mac/Tests/*.test.mjs` (`node --test`). |
| Shared | `shared/dropbox-folder.mjs` | Paste-only Dropbox folder listing. |
| Engine | aria2 1.37.0 | Bundled `aria2c` does all transfers (segmented, resumable, `.aria2` checkpoints). Windows build downloads it from the official aria2 GitHub release. |
| Releases | `.github/workflows/gob-release.yml` | Builds Windows + Mac, generates `gob-update.json` manifest (url, size, sha256 per platform), publishes `gob-v<version>` releases. Needs repo secret `GOB_DRIVE_API_KEY`. |
| Updater | `updates.mjs` / `GOB-Update.ps1` | Reads `releases/latest/download/gob-update.json`, verifies SHA-256, installs. |

How a Dropbox download works now (keep this behavior):
1. Rewrite the share link to `?dl=1` (and `raw=1` fallback for files inside shared folders); direct `dl.dropboxusercontent.com` links are used as-is.
2. Probe with a `Range: bytes=0-4095` request: confirm HTTP 206, total size from `Content-Range`, SHA-256 of the first bytes, strong ETag. Reject HTML pages. Check MP4/ZIP headers where relevant.
3. Run aria2 with N connections into `name.<id>.part` + `.aria2` checkpoint in the destination folder, saving the checkpoint every 5 s.
4. On a retryable failure, reopen the share link, confirm it is the same file, retry.
5. Verify (size, prefix hash, MP4/ZIP header, optional user SHA-256, Drive MD5), then rename `.part` to the final name. A `.ready.json` marker lets a completed-but-unrenamed file be finished offline.
6. Folders: list every file via `https://www.dropbox.com/list_shared_link_folder_entries` (paste-only, using the `__Host-js_csrf`/`t` cookie from the share page), save a manifest snapshot, download files as separate child jobs into the original structure, optional ZIP at the end.

## 2. Problems to fix (verified by reading the code and Sam's logs)

1. **Google Drive fails instantly.** Real log from Sam (5-file public folder, 7.5 GiB): listing succeeded in 2 s, then both started files failed within 8 s with `Google Drive blocked automated requests (HTTP 403)`. Cause: media is fetched via `https://www.googleapis.com/drive/v3/files/<id>?alt=media&key=<shared app key>`. Google treats anonymous API-key media downloads as bots, and every GOB user shares one key. Then GOB marks the whole folder `ProviderRestricted` and stops instead of waiting.
2. **Brutal mode collapses.** 16 connections often triggers 429/503 from Dropbox, and the very first retryable error drops that download to **1 connection for the rest of the run** (normal mode halves each time). Max 6 rounds, then hard failure.
3. **Folder downloads crawl.** Normal mode: strictly 1 file at a time. Brutal: 3 at a time, but if any one file needs recovery the **whole folder** drops to 1 file × 1 connection.
4. **Stuck at 99%.** Nothing kills a connection that is alive but trickling (only a 30 s total-silence timeout). No `--lowest-speed-limit`.
5. **Over-strict safety checks** cause false failures (e.g. "different file" if an ETag changes between probes even when size and prefix match).
6. **Only one single-file download runs at a time** (global mutex).
7. **Two separate engines** (PowerShell + Node) → every fix is done twice. The Windows GUI is the source of the "bugged up" look.

## 3. Decisions already made (do not reopen)

- **One app for Windows and macOS: Electron + Node**, built from the existing Mac Node engine (`mac/Sources/engine.mjs`, `google-drive.mjs`, `dropbox-folder.mjs`, `updates.mjs`), refactored, fixed and tested. aria2c stays the transfer engine, bundled per platform. Windows is the primary target (Sam's machine); macOS builds are for his team.
- **No Google sign-in, no sign-up of any kind.** Do not add OAuth. Do not embed rclone (its Drive backend needs OAuth).
- **The retro UI is approved.** Implement it faithfully (section 6).
- **GitHub only for distribution**: GitHub Releases for downloads/updates, GitHub Pages (`/docs` on `main`) for the landing page. No other hosting, no paid services, no code-signing purchases.
- Keep the existing release-asset names and the `gob-update.json` manifest format so that **1.2.4 installs can update themselves to 2.0** (see 5.4).

## 4. Target architecture

```
app/
  package.json            electron, electron-builder (pin exact versions)
  main/                   Electron main process
    main.mjs              window (frameless, custom retro title bar), tray, single-instance lock, IPC
    engine/               transfer engine (from mac/Sources/engine.mjs, split into modules)
      dropbox.mjs         link parsing, probe, folder listing (from shared/dropbox-folder.mjs)
      gdrive.mjs          Drive listing + no-sign-in media download (section 5.2)
      aria2.mjs           spawn aria2c with --enable-rpc, read progress over JSON-RPC (not console scraping)
      scheduler.mjs       queue, per-provider concurrency, adaptive connections (section 5.3)
      verify.mjs          prefix hash, MP4/ZIP header, SHA-256/MD5, final rename
      store.mjs           jobs/history persistence (JSON, atomic writes), per-job text log
    updates.mjs           GitHub manifest updater (section 5.4)
  preload/preload.cjs     contextBridge API only; contextIsolation on, nodeIntegration off, sandbox on
  renderer/               the retro UI (plain HTML/CSS/JS or a small framework; no heavy UI kit)
  resources/              aria2c binaries, icons
  test/                   node --test unit tests + integration tests against a local fixture server
```

Rules:
- Renderer never touches the filesystem or network directly; everything goes through a narrow, validated IPC API.
- Share links are secrets: never log full URLs or API keys; keep the existing redaction behavior.
- Data folder: `%LOCALAPPDATA%\GOB` on Windows, `~/Library/Application Support/GOB` on Mac. Leave the old 1.x data folder (`%LOCALAPPDATA%\DropboxDownloader`) untouched. On first launch, if it exists, show a one-time note that old 1.x history stays there; offer "Open old data folder". Do **not** try to convert old PowerShell job records.
- Partial files (`*.part`, `*.aria2`) stay next to the destination as today, so resume survives reinstalls.
- **Resume unfinished 1.x downloads:** when a 2.0 job targets a filename and folder where a 1.x partial set exists (`<name>.<16 hex>.part` + `.part.aria2` + `.part.resume.json`), reuse it if the saved `SourceKey`/size/prefix match the new link, exactly like 1.x's `Find-RefreshedPartial`. So a user who updates mid-download can paste the same link, same name, same folder and continue instead of starting over. Test this with a partial made by 1.2.4.

## 5. Engine work

### 5.1 Dropbox (preserve, then improve)
- Port the full current behavior from section 1, including: `dl=1` / `raw=1` modes, direct links, range probe, refreshed-link checkpoint matching, `.ready.json` offline finish, folder listing with pagination/voucher checks, safe local filename mapping (`Convert-FolderComponent` rules), reparse-point/symlink refusal, FAT32 4 GB check, free-space check, Windows rename retry on sharing violations, one-pass fallback when ranges are refused, folder ZIP output assembled after all files verify.
- Relax the source-identity check: treat a download as the same file when **size + prefix hash** match; ETag mismatch alone is a log warning, not a failure.
- Allow several single-file jobs to run at once (default 2, setting 1–4).

### 5.2 Google Drive without sign-in (the main fix)
- **Listing:** keep Drive API v3 `files.list` with the restricted API key (`GOB_DRIVE_API_KEY`, injected at build time from the repo secret, never committed). It works today. Keep shortcut resolution, resource keys (`X-Goog-Drive-Resource-Keys`), Workspace-doc detection.
- **Downloading:** stop using `googleapis.com ... alt=media&key=`. Use the public web download endpoint the browser uses:
  `https://drive.usercontent.google.com/download?id=<ID>&export=download&confirm=t` (+ `&resourcekey=<KEY>` when present).
  - Follow redirects. If the response is `text/html`, parse the page: if it is the "can't scan for viruses" confirmation form, submit its hidden fields (`id`, `export`, `confirm`, `uuid`, etc.) to the form `action`; if it says the file's download quota is exceeded / too many users, mark that file `Quota (retry later)` and continue with other files; if it is the "automated queries"/sorry page, trigger the provider cooldown below.
  - Probe range support with `Range: bytes=0-4095`. If 206 → resumable aria2 download with a small connection count (start at 2). If 200 → single-stream download, and still try `Range` on later resumes.
  - Verify every Drive file against the `md5Checksum` from the listing (already supported).
- **Pacing:** Drive folders run at most 2 files at once, 2 connections each, with 1–3 s jitter between starts. On a 403 "automated queries" or 429: pause **only Drive jobs**, cooldown 2 → 5 → 15 → 30 min (show a live countdown in the UI: "Google is rate-limiting. Retrying in 4:32"), then resume automatically from checkpoints. Never fail the whole folder because of a temporary block. After 6 cooldowns in a row, mark the job "Paused by Google, press Resume to try again".
- Keep an optional fallback: if the usercontent endpoint is unusable for a file, try the old API-key `alt=media` route once before cooling down.
- Never print the API key; keep the existing `AIza…` redaction.

### 5.3 Speed and reliability
- Run aria2 with: `--max-connection-per-server=N --split=N --min-split-size=8M --lowest-speed-limit=20K --max-tries=0 --retry-wait=3 --timeout=20 --connect-timeout=10 --auto-save-interval=5 --file-allocation=none --continue=true --always-resume=true --allow-overwrite=false --auto-file-renaming=false --stream-piece-selector=geom --uri-selector=adaptive --enable-rpc --rpc-listen-all=false --rpc-secret=<random>`, and `--file-allocation=falloc` on NTFS if it measurably helps. `--lowest-speed-limit` is what fixes the 99% stalls: it drops trickling connections so aria2 reopens them.
- **Adaptive connections per job (replace the current "drop to 1" logic):** Normal default 8, Brutal default 16 (setting range 1–16). On 429/503/connection-refused bursts, halve (min 2). After 60 s without errors, step back up by 2 until the target. Never permanently pin a job to 1 connection.
- Never give up on transient errors: unlimited retries with backoff (cap 60 s) for network errors, 5xx, 429 — as long as the source still proves to be the same file. Stop only on permanent errors (404, permission denied, file changed, disk full) with a clear message.
- **Folders:** Dropbox default 3 files in parallel (Brutal 4), with a shared connection budget (default 16 total, Brutal 24). A struggling file is slowed down on its own; other files keep their speed.
- Sleep/network loss: detect resume-from-sleep and network changes (Electron `powerMonitor`, `net.isOnline`), pause aria2 cleanly, and continue automatically when the network returns.
- Prevent system sleep while downloads are active (`powerSaveBlocker`), with a setting to turn it off.

### 5.4 Updates (1.2.4 → 2.0 must work)
- Keep `gob-update.json` at `releases/latest/download/` with the same schema and platform keys the 1.2.4 updaters read. Read `windows/GOB-Update.ps1`, `mac/Sources/updates.mjs` and `mac/Sources/install-update.sh` and confirm the exact asset each expects.
- Windows — **critical, verified in `windows/GOB-Update.ps1` and the release workflow:** the manifest's `windows` asset is `GOB.exe`, which is a copy of the Inno Setup installer (`Copy-Item GOB-Setup.exe GOB.exe` in `Build-Windows.ps1`). The 1.2.4 updater only accepts a URL ending in `GOB.exe` or `GOB-Setup.exe`, refuses files over 300 MB, checks size + SHA-256, waits for the GUI to exit, then runs it with **Inno Setup flags**: `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /GOBWAITPID=<pid>`. An NSIS installer would not understand these flags. Therefore:
  - **Keep Inno Setup for the 2.0 Windows installer.** Package the Electron app folder (electron-builder `--dir` output, or electron-packager) with an updated `windows/GOB-Setup.iss` that keeps the **same `AppId` `{C46118B1-B164-42ED-8CA7-687DC2ED8B75}`**, `PrivilegesRequired=lowest`, `DefaultDirName={localappdata}\Programs\GOB`, and the existing `GOBWAITPID` wait logic. Same AppId means it upgrades the 1.2.4 install in place: same folder, same Start-menu entry, one uninstaller.
  - The installer must delete the old 1.x program files it replaces (PowerShell scripts, old `GOB.exe` launcher) but never user data or downloads, then relaunch GOB after a silent update.
  - Publish `GOB-Setup.exe`, `GOB.exe` (identical copy) and `GOB-Windows-Portable.zip`; manifest `windows` entry keeps pointing to `GOB.exe`. Keep the installer under 300 MB.
  - 2.0's own updater uses the same flow (download, verify, run the Inno installer silently, relaunch).
- Mac — **verified in `mac/Sources/install-update.sh`:** the 1.2.4 Mac updater unzips with `ditto -x -k` and expects the app at **`GOB for Mac/GOB.app`** inside the zip (not at the root), runs `codesign --verify --strict --deep` on it and refuses it if that fails, then swaps it in place of the old app and opens it. So ship `GOB-Mac-Apple-Silicon.zip` and `GOB-Mac-Intel.zip` with exactly that folder layout (build them with `ditto -c -k --keepParent`), and sign the whole Electron bundle so the strict deep verify passes (ad-hoc `codesign --force --deep -s -` on all nested frameworks/helpers, then verify with the same command the updater uses). Keep each zip under 300 MB.
- 2.0's own updater: same manifest, SHA-256 check before install, "Update GOB" button only when no transfer is active, checks on launch and hourly.
- Update the release workflow to build the Electron app on `windows-latest`, `macos-13` (Intel) and `macos-14` (Apple Silicon, native this time), generate the manifest from the real bytes, and keep the existing "publish only after tests pass" gate. Keep the old PowerShell/Swift sources in an `legacy/` folder (moved, not deleted) and stop building them.

## 6. The retro interface (approved design)

Reference files in this repo:
- `docs/design/gob-retro-app-prototype.dc.html` — the approved interactive prototype. Its markup and the `<style>` block inside `<helmet>` are the source of truth for layout, sizes, colors, fonts and motion. (Template holes like `{{t.bg}}` map to the theme values in its script.)
- `docs/design/references/retro-ui-pink.png` and `retro-80s-coral.png` — Sam's mood references.
- `docs/index.html` — the landing page in the same style.

Design system:
- Fonts: **Bricolage Grotesque** 800 (headings), **DM Sans** 400/500/700 (body), **Silkscreen** (pixel readouts, chips, speeds). Bundle the font files in the app (no network needed).
- Ink `#1E1A1D`; window cream `#FFF8F2`; panel `#FFF1E6`; cards white; muted text `#4A4248`.
- 2.5 px ink outlines, 14–22 px radii, hard offset shadows (no blur): `4–8px 4–8px 0`.
- Themes (Settings, live switch, remembered): **Retro Pink** bg `#FF8AD8`, shadow/fill `#5BBFBA`, accent `#D9B8FF`, screen `#7FE3DC`; **80s Coral** bg `#FF5A4E`, shadow `#1E1A1D`, accent `#FFE9A8`, fill `#FF5A4E`, screen `#FFB199`; **Night Matte** bg `#2A2629`, shadow/fill `#FF8AD8`, accent `#D9B8FF`. Status chips: downloading = accent, paused `#FFE9A8`, verified `#BDEBD9`, failed `#FFB4AE`. Provider badges: Dropbox `#A9DDF7` "DB", Drive `#FFE9A8` "GD".
- Motion (all must exist, all respect `prefers-reduced-motion`):
  - Buttons lift 2 px on hover and **press in** 3 px with the shadow collapsing on click.
  - Cards bounce in when added (`cubic-bezier(.2,1.4,.4,1)`), slide/fade out when removed.
  - Tabs fade up on switch. Toggles slide with a springy knob.
  - Progress bars animate width and show moving diagonal stripes while downloading; stripes stop when paused.
  - Window: custom frameless title bar with the three round buttons (yellow minimize, accent maximize, red close); animate minimize/restore with a short scale + fade of the window content; double-click title bar to maximize.
  - Pixel "TOTAL SPEED" readout in the sidebar with a blinking cursor.
- Screens:
  - **Downloads:** "Paste a link, grab the bytes." card: link field (auto-detect provider and file/folder as you type, show a chip "Dropbox folder", "Drive file", etc.), Save-to folder with Change, **Brutal speed** toggle, **Folder / One ZIP** segmented control, Start download (becomes "Add to queue" while busy). Advanced options hidden behind a "More" disclosure: custom filename, put in subfolder, connections, speed cap, expected SHA-256, one-pass. Queue list of job cards: provider badge, name, meta (type · files · size · provider), status chip, Pause/Resume, Remove (with confirm dialog for "Remove from list" vs "Delete downloaded files", moving only GOB-tracked files to Recycle Bin/Trash), progress bar, pixel readout `47% · 38.2 MB/S · 12 MIN LEFT · 16 CONN`, "SHOW FILES" expander for folders with per-file mini bars, failed-file list with Retry. Drive cooldown countdown shown on the card. Drag-and-drop a link or `.url` file onto the window to add it. Paste-detect: if the clipboard holds a Dropbox/Drive link when the window gains focus, offer it in a small toast.
  - **History:** finished/failed jobs, newest first, search box, Open file, Show in folder, Open log, Download again, Remove.
  - **Settings:** Theme cards, connections per file, files in parallel, Brutal by default, default save folder, notifications on finish/failure, keep PC awake, launch at startup, check for updates + current version, open data folder, clear leftover partial files (with confirm).
- Every control is a real `<button>`/`<input>` with labels, keyboard focus visible (ink offset shadow), 44 px targets, contrast ≥ 4.5:1. Windows minimum window size ~980×680; layout must still work at that size.
- Native notifications on finish/failure, taskbar/dock progress (`setProgressBar`), tray icon with Show / Pause all / Quit.

## 7. Landing page

Branch `gob-2-landing-page` has `docs/index.html` + `docs/GOB.png`. When 2.0 is released: update the page for 2.0 (real screenshots of the new app saved under `docs/`, Drive support stated honestly: public links, no sign-in, Google may rate-limit very popular files), merge to `main`. GitHub Pages must be enabled by Sam (Settings → Pages → `main` / `/docs`); if it is not on yet, try `gh api -X POST repos/motionsamm-lgtm/dropbox-downloader/pages -f "source[branch]=main" -f "source[path]=/docs"`; if that is refused, tell Sam in the final report.

## 8. Testing (must pass before release)

1. Port and extend `mac/Tests/*.test.mjs` to the new engine; run with `node --test`.
2. Local fixture server (extend `.github/scripts/control-fixture-server.py` or write one in Node) that simulates: ranges on/off, 429 with Retry-After, 503 bursts, connections that stall at 99% (trickle 1 KB/s), mid-transfer disconnects, ETag changes with identical bytes, changed content, HTML pages instead of files, the Drive virus-scan confirmation form, the Drive "automated queries" page, the Drive quota-exceeded page. Every case must end correctly (finish, cool down and finish, or fail with the right message).
3. **Real Dropbox tests on this Windows PC:** a public test folder the release workflow already uses (see `.github/scripts/test-real-folder.mjs` / `test-real-windows-folder.ps1` for the link), plus pause/resume mid-file, kill the app mid-file and resume, pull the network cable/disable Wi-Fi mid-file and confirm automatic recovery. Compare 2.0 vs 1.2.4 speed on the same file and record both in `docs/GOB-2-TEST-REPORT.md`.
4. **Real Google Drive test:** use the public test folder link Sam gives in the starting message. If he gave none, finish everything else first, then ask him for one (an allowed stop condition). Download it twice (once uninterrupted, once with a pause and an app restart in the middle) and verify MD5 for every file.
5. Upgrade test (must pass before the public release, because every existing user updates this way): install 1.2.4 from the existing release, then run its real updater (`GOB.exe --update Install ...`, see `.github/scripts/test-windows-upgrade.ps1` and `test-live-windows-update.ps1`) against a local or test-tag manifest that points to the 2.0 `GOB.exe`. Confirm: silent install succeeds, there is still exactly one GOB in Start menu and in Apps & features, 2.0 launches, old program files are gone, user data and partial downloads are intact. Do the Mac equivalent with `mac/Sources/install-update.sh` for the zip. Remember that `releases/latest` goes live for everyone the moment a non-pre-release is published, so never publish 2.0.0 as a normal release until this passes.
6. Run the UI at 980×680 and full screen, in all three themes; click through every screen and dialog; check reduced-motion mode.
7. Run a Defender custom scan on the built installer (as the old workflow does). Do not disable Defender or add exclusions.

## 9. How to work

- Branch: `gob-2` from `main` (merge `gob-2-landing-page` into it first). Commit after each meaningful step with clear messages; push regularly. Open a PR `GOB 2.0` to `main` early and keep it updated with a checklist of this plan.
- Order: (1) scaffold Electron app + aria2 RPC wrapper; (2) port Dropbox single-file + folder engine with tests; (3) scheduler and speed fixes; (4) Drive no-sign-in downloader + fixture tests; (5) retro UI wired to the engine; (6) updater + installers + release workflow; (7) full test pass; (8) release `gob-v2.0.0` and update the landing page.
- Release only when every test in section 8 that can run here passes. Version `2.0.0`. Write `docs/GOB-2.0.0.md` release notes in plain language for non-technical users.
- Keep a running log in `docs/GOB-2-PROGRESS.md`: what is done, what is next, anything blocked. If the session is interrupted, the next session continues from that file.

## Stop conditions (the only times to pause and ask Sam)

1. A real public Google Drive test folder is needed and none exists.
2. Something needs Sam's GitHub account settings that the CLI cannot change (e.g. enabling Pages, adding the `GOB_DRIVE_API_KEY` secret if it is missing).
3. A step would delete Sam's files or data outside the repo, or would publish a release that failed tests.

Otherwise: decide, log the decision, continue. Finish with a short report to Sam in plain language: what changed, how to install 2.0, the test results (including speed comparison), and anything still open.
