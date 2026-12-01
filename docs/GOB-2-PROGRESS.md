# GOB 2.0 — progress log

Running log for the build plan in `docs/GOB-2-BUILD-PLAN.md`. If a session is interrupted, continue from "Next".

## Done
- 2026-12-01 — Branch `gob-2` from `main`, merged `gob-2-landing-page`.
- 2026-12-01 — Phase 1: `app/` Electron scaffold (pinned versions), aria2 JSON-RPC wrapper (`app/main/engine/aria2.mjs`).
- 2026-12-01 — Phase 2–4: engine ported and split into modules (`dropbox`, `gdrive`, `probe`, `verify`, `zip`, `store`, `scheduler`, `downloader`).
  - Dropbox: dl=1/raw=1, direct links, range probe, relaxed identity (size + prefix; ETag only warns), folder listing, safe names, link/junction refusal, FAT32 4 GB check, free-space check, rename retries, one-stream fallback, folder ZIP after verification.
  - Speed: several jobs at once (default 2), adaptive connections (halve on 429/503, +2 after 60 s calm, never pinned to 1), unlimited retries with backoff capped at 60 s, `--lowest-speed-limit=20K` stall fix, parallel folder files with a shared connection budget.
  - Drive: downloads via `drive.usercontent.google.com` (no API key on media), virus-scan form handling, quota → "Quota (retry later)", "automated queries"/429 → Drive-only cooldown 2/5/15/30 min with live countdown, "Paused by Google" after 6 in a row, API media route tried once as fallback, MD5 verification.
  - Tests: `app/test` — 23 integration tests (real aria2 vs local fixture server) + listing/Drive/unit tests, all passing on Windows.

## Next
- Phase 5: Electron main process (frameless window, tray, IPC, power/network handling) + retro UI.
- Phase 6: updater, electron-builder installers, release workflow.
- Phase 7–8: full test pass, release, landing page.

## Blocked / needs Sam
- GitHub: this PC has no stored GitHub login, so pushing and releasing need `gh auth login` once (stop condition 2). Work is committed locally until then.
