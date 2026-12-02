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

- **2 Dec 2026: GOB 2.0.0 released** (Dropbox-only; Google Drive hidden behind `experimentalDrive`, decision 28). PR #15 merged; publishing run 46853818478 built and tested everything again from `main`, published `gob-v2.0.0` as Latest; `verify-public` passed. Coral icon (decision 27). Apple Silicon zip cross-built on Intel (decision 26).
- Live check: the real GOB 1.2.4 Windows client updated itself to 2.0.0 from the public feed and the updated app passed its smoke test (run 46857365516, workflow `gob-verify-live.yml`). The release run's own live check had failed because the test script gave 1.2.4's launcher 3 arguments instead of 4 (no request ID) and didn't wait for Inno Setup; fixed on `main`.
- `gob-update.json` checked against the published assets: version 2.0.0; Windows GOB.exe 120,706,506 bytes, Apple Silicon 126,100,203, Intel 133,358,782; every SHA-256 matches GitHub's asset digest.
- Landing page live from `gh-pages` (decision 29) on the redesigned page, with 2.0 text, coral icon, screenshots and Drive "in testing"; `docs/index.html` on `main` is the same file.

## Next
- Google Drive: the Drive lab on branch `drive-lab` (`docs/DRIVE-LAB.md`). Drive stays hidden until it passes Sam's bar and Sam says so.
- Optional: the native Apple Silicon job keeps trying on each release run; it never blocks a release.

## Blocked / needs Sam
- Nothing.
