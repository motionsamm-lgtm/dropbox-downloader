# GOB 2.0 — progress log

Running log for `docs/GOB-2-BUILD-PLAN.md`. If a session is interrupted, continue from "Next".

## Done (1 Dec 2026)
- Branch `gob-2` from `main`, merged `gob-2-landing-page` (including Sam's plan update).
- Phase 1–4: Electron app in `app/`, aria2 JSON-RPC engine, Dropbox port, scheduler/speed fixes, no-sign-in Drive downloader with cooldowns and quota handling, 1.x partial resume. 52 automated tests pass.
- Phase 5: retro UI (all screens, three themes, dialogs, drag-and-drop, clipboard detection, tray, notifications, taskbar progress, keep-awake, sleep/network holds).
- Phase 6: updater (same manifest; Inno flags), Inno Setup installer with 1.x AppId, Mac ad-hoc signed ZIPs in the `GOB for Mac/GOB.app` layout, new release workflow with upgrade gates, 1.x moved to `legacy/`.
- Phase 7 (local part): real Dropbox, real Drive (once per file), 1.2.4 vs 2.0 speed, UI checks. See `docs/GOB-2-TEST-REPORT.md`.

- GitHub login done; `gob-2` pushed, PR "GOB 2.0" open, `GOB_DRIVE_API_KEY` secret present.
- Release workflow (publish off), run 46667046860: tests on Linux/Windows/Mac, Windows Inno build, smoke test, real Dropbox pause/restart, **1.2.4 → 2.0 upgrade with 1.2.4's own updater: pass**, Defender scan, Intel Mac build + Mac upgrade helper: pass. CI fixes on the way: slower fixture files for fast runners, aria2 download retries, fail-fast Windows test step, Inno Setup installed on the runner, ISCC path fix.

## Next
1. Apple Silicon Mac job: GitHub gave it no runner 6 times on 1 Dec (`macos-latest` x4, `macos-15`, `macos-26`: "not acquired ... capacity constraints"). Everything else passed in runs 46667046860, 46673254046, 46676592888. Sam chose (1 Dec): retry tomorrow, 2 Dec, together with the real Drive check. No cross-build.
2. Done 2 Dec: real Drive check with the release build, MD5 matched (TEST-REPORT 3; decision 25 - it was 20.5 h, not 24 h, after the last download).
3. Merge to `main`, run the release workflow with publish on (`gob-v2.0.0`), enable Pages.

## Blocked / needs Sam
- Apple Silicon runner: 7 cancellations on 1-2 Dec; retrying (up to 6 re-runs of run 46832038288).
