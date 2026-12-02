# GOB 2.0 — test report

Windows 11 Pro PC (Sam's machine), 1 December 2026, branch `gob-2`. CI results get added when the release workflow runs.

## 1. Automated tests (`cd app && npm test`) — 52/52 pass

| Area | What's covered |
| --- | --- |
| Engine vs. local fixture server (real aria2 1.37) | normal file, no range support → one stream, 429 bursts (eases off, never pinned to 1 connection), 503 bursts, connection trickling at 99% (recovered in ~11 s), mid-transfer disconnect, ETag change with identical bytes (warning only), changed content (refused, partial kept), HTML page instead of file, 404, pause → app restart → resume from checkpoint, **hard kill mid-file → next launch continues from checkpoint**, **unfinished GOB 1.x partial continued**, 2 downloads at once, SHA-256 mismatch, fake MP4 refused |
| Google Drive (fixture) | virus-scan confirmation form + MD5, "automated queries" → cooldown with live countdown → finishes, quota page → "Quota (retry later)", quota only on whole-file requests, 6 cooldowns in a row → "Paused by Google", no range support, folder with one quota file (others finish; Resume finishes it later), MD5 mismatch |
| Folders | Dropbox folder in parallel into the original tree (incl. empty file and empty subfolder), One ZIP (verified ZIP, staging removed), remove keeps files / delete trashes only GOB's files |
| Units | link parsing, auto-detect, identity rule, adaptive connections, backoff, Drive cooldown steps 2/5/15/30, connection budget, aria2 options, header checks, log redaction, ZIP64 writer checked by Python's `zipfile` |
| Ported 1.x tests | Dropbox folder listing (4), Drive listing/API (8) |

The disconnect test timed out once while a 2.3 GB real Drive download was using the same network; it passed 6/6 alone and in the next full run.

## 2. Real Dropbox (public test folder from the 1.x workflow: 20 files, 5.1 MB)

- Downloaded through the 2.0 UI: 20/20 files verified, original names and structure.
- **Speed, 2.0 vs 1.2.4** — same PC, same aria2c, same folder, 3 runs each. 1.2.4 = its own transfer engine (`legacy/mac/Sources/engine.mjs`, the same algorithm as the 1.2.4 apps), run with `app/scripts/compare-124.mjs`:

| Mode | GOB 1.2.4 | GOB 2.0 | Faster by |
| --- | --- | --- | --- |
| Normal | 114.2 s (108–118) | 33.4 s (32–34) | 3.4× |
| Brutal | 41.7 s | 27.0 s | 1.5× |

  This folder has many small files, so it mostly measures per-file overhead and parallel files. No large public Dropbox test file was available for a single-file comparison.

## 3. Real Google Drive (Sam's public test folder, no sign-in, no API key)

| Test | Result |
| --- | --- |
| `Copy of C1224.MP4`, 2.24 GiB, uninterrupted | **Completed, verified** (size + first-bytes hash) in 261 s, 8.6 MiB/s average, 2 connections, no Google blocks. MD5 af6941f4be8f844c57e153423ff907ca. |
| `C1461.MP4`, 5.0 GiB, pause at 40% + simulated app restart | Resumed after the restart, then Google switched the file to its "Quota exceeded" page → GOB marked it **Quota (retry later)**, no loop, partial kept. |
| Folder state on 1 Dec | Google shows "Quota exceeded" for most files in the folder (5 of 6 checked) for whole-file downloads. This is Google's per-file ~24 h limit, which matches the failures Sam saw in 1.x. |

Bug found and fixed here: Google still served small byte ranges for quota-locked files while refusing whole-file requests, which aria2 always makes first, so aria2 looped on "Download aborted". GOB now checks the whole-file request too and marks the file Quota. GOB does not get around the quota with small ranges.

**Final check with the release build (2 Dec, run 46832038288, commit 3b43f23):** the packaged app's own engine code and bundled aria2c, with the Drive API key baked into the build, downloaded `Copy of C1224.MP4` (2,349,130,095 bytes) in 251 s (8.9 MiB/s): **Completed, "Google Drive MD5 matched"** (af6941f4be8f844c57e153423ff907ca, same as 1 Dec). Run headless (`scripts/real-test.mjs` against the unpacked `app.asar`) because the UI could not be driven unattended. Note: this was ~20.5 h after the 1 Dec download, not 24 h (see decision 25).

## 4. UI (plan 8.6)
Screenshots at 980×680 and full screen in Retro Pink, 80s Coral and Night Matte for Downloads, History and Settings; More panel, link-type chip, bad-link message, remove dialog (Escape closes it, safe default focus), reduced-motion (animations drop to 0 s), first-launch 1.x data note. A real Dropbox folder was downloaded through the UI.

## 5. Packaging
- Windows: Inno Setup installer with 1.x AppId, 118 MB (1.2.4 limit 300 MB). The packaged app passes `GOB.exe --smoke-test` (UI loads, aria2 starts).
- Network loss: covered by the engine's offline wait and the main-process hold/release on `net.isOnline()` / sleep. A physical Wi-Fi pull was not done from here; please try it once (start a big download, turn Wi-Fi off for a minute, turn it back on).

## 6. Release workflow on clean GitHub runners (publish off)
Run 46667046860, 1 Dec 2026:

| Gate | Result |
| --- | --- |
| 52 tests on Ubuntu, Windows, macOS Intel | pass |
| Windows: Inno Setup build, size limit, `--smoke-test` | pass |
| Windows: real Dropbox folder with pause and restart | pass |
| Windows: **real GOB 1.2.4 installed, its own updater upgrades to this build** (one Apps & features entry, one shortcut, old files gone, GOB reopens, user files kept) | pass |
| Windows: Defender custom scan | pass |
| macOS Intel: build, `codesign --verify --strict --deep`, 1.2.4 `install-update.sh` upgrade | pass |
| macOS Apple Silicon | waiting for a GitHub runner (capacity) |
