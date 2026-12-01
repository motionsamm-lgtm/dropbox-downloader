# GOB 2.0 — decisions log

Decisions not covered by `docs/GOB-2-BUILD-PLAN.md`, one line of reasoning each.

| # | Decision | Why |
| --- | --- | --- |
| 1 | Pinned Electron **45.3.2** and electron-builder **26.18.1**. | Newest releases that were at least two weeks old when the build started (1 Dec 2026); exact pins keep builds reproducible. |
| 2 | One aria2c daemon per app, driven over JSON-RPC; each file is one aria2 download (gid). | Matches plan 5.3; avoids one process per transfer and gives exact progress without console parsing. |
| 3 | Mac update ZIPs contain `GOB for Mac/GOB.app`, not `GOB.app` at the root. | The real 1.2.4 `mac/Sources/install-update.sh` unpacks to `unpacked/GOB for Mac/GOB.app`; the plan's "at the root" would break 1.2.4 → 2.0 Mac updates. 2.0's own updater accepts both layouts. |
| 4 | The manifest's `windows` asset stays `GOB.exe` (a copy of `GOB-Setup.exe`); `GOB-Setup.exe` is also published. | 1.2.4's `GOB-Update.ps1` and the old release job use `GOB.exe`; its URL check allows `GOB.exe` or `GOB-Setup.exe`. |
| 5 | Jobs that were running when GOB closed (or crashed) continue automatically on the next launch. Paused jobs stay paused. | "Kill the app mid-file and resume" should not need extra clicks; resume still re-checks the source and checkpoint first. |
| 6 | The "ready to publish" proof lives in the job record (`job.ready`), not a separate `.ready.json` file. | Same offline-finish behaviour as 1.2.4 (verify, then rename without the network) with one source of truth. |
| 7 | Partial files are named `<name>.<first 8 chars of job id>.part` (+ `.aria2`) next to the destination. | Short, unique, visible, survives reinstalls (plan rule). |
| 8 | "One ZIP" folders are built by GOB's own store-only ZIP64 writer and verified by re-reading every entry's CRC-32. | Works the same on Windows and Mac (1.x used macOS-only `ditto`/`unzip`); footage is already compressed so "store" is as fast as a copy; ZIP64 handles files over 4 GB. |
| 9 | For "One ZIP", files are first downloaded into `<name> (GOB files)`, which is removed only after the ZIP verifies. | Never lose verified bytes if ZIP assembly fails. |
| 10 | Google Drive uses 2 connections per file (4 with Brutal), 2 files at once in folders. | Plan 5.2 says "start at 2"; Brutal stays a user choice but is kept modest because Drive rate-limits aggressively. |
| 11 | When a build has no Drive API key (local dev builds only), Drive folders are listed from the public folder page; refused above 49 items. | Lets the no-sign-in downloader be tested without the repo secret; release builds always use the API key listing (with MD5s). |
| 12 | Settings has both "Downloads at once" (1–4, default 2) and "Files in parallel" for folders (1–6, default 3; Brutal adds 1). | The plan lists both behaviours (5.1 and 5.3); exposing both keeps them independent. |
| 13 | "Connections per file" sets Normal mode (default 8); Brutal always targets 16; a job's "Connections" option overrides both. | Plan 5.3 defaults; one simple setting. |
| 14 | Real Google Drive test uses a subset of Sam's test folder (the folder is 25 files / 343 GB; this PC has ~260 GB free on its largest drive). | Downloading the whole folder twice is physically impossible here; the subset still covers listing, usercontent download, pause, restart and MD5. |
| 15 | aria2 `--lowest-speed-limit` is turned off when a speed cap is set. | With a cap, every connection can legitimately be slower than 20 KB/s; otherwise aria2 would keep dropping them. |
