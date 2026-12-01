# GOB 2.0 — progress log

Running log for `docs/GOB-2-BUILD-PLAN.md`. If a session is interrupted, continue from "Next".

## Done (1 Dec 2026)
- Branch `gob-2` from `main`, merged `gob-2-landing-page` (including Sam's plan update).
- Phase 1–4: Electron app in `app/`, aria2 JSON-RPC engine, Dropbox port, scheduler/speed fixes, no-sign-in Drive downloader with cooldowns and quota handling, 1.x partial resume. 52 automated tests pass.
- Phase 5: retro UI (all screens, three themes, dialogs, drag-and-drop, clipboard detection, tray, notifications, taskbar progress, keep-awake, sleep/network holds).
- Phase 6: updater (same manifest; Inno flags), Inno Setup installer with 1.x AppId, Mac ad-hoc signed ZIPs in the `GOB for Mac/GOB.app` layout, new release workflow with upgrade gates, 1.x moved to `legacy/`.
- Phase 7 (local part): real Dropbox, real Drive (once per file), 1.2.4 vs 2.0 speed, UI checks. See `docs/GOB-2-TEST-REPORT.md`.

## Next
1. Push `gob-2`, open PR "GOB 2.0" (needs GitHub login on this PC: `gh auth login`).
2. Check the `GOB_DRIVE_API_KEY` secret exists; run the release workflow from `gob-2` with publish off (builds + all gates incl. 1.2.4 → 2.0 upgrade on Windows/Mac).
3. Final real Drive check with the built release app after Google's quota resets (once per file per day).
4. Merge to `main`, run the release workflow with publish on (`gob-v2.0.0`), update landing page with real screenshots, enable Pages.

## Blocked / needs Sam
- No GitHub login on this PC, so nothing can be pushed or released yet (stop condition 2).
