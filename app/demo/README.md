# GOB demo mode (infomercial only, never shipped)

Runs the **real** GOB 2.0 renderer (`renderer/index.html`, `app.js`, `styles.css`) in a browser with a fake engine. No network, no Electron, no downloads. Nothing in `renderer/` changes: `scripts/demo-server.mjs` adds `demo/fake-api.js` before `app.js` and `demo/scenes.js` after it. `app/demo/` and `app/scripts/` are not in the electron-builder file list (checked by `test/demo-not-shipped.test.mjs`).

```powershell
cd C:\Claude\dropbox-downloader\app; npm run demo
```
Then open `http://127.0.0.1:4321/?demo=paste` in a 1920x1080 window (device scale 100%, browser full screen F11).

| Scene | ms | What happens (real UI) |
|---|---|---|
| empty | 1500 | Empty queue |
| paste | 4200 | Cursor clicks the link box, the Dropbox folder link types in, the chip pops to DROPBOX FOLDER |
| start | 5200 | Cursor clicks Start download, the job bounces in, SHOW FILES opens the file list |
| brutal | 5000 | Job at 18% (Normal), cursor flips Brutal speed, speed climbs to the Brutal number, 8 → 16 CONN |
| offline | 6000 | At 0.9 s: OFFLINE note, PAUSED · PROGRESS SAVED. At 3.2 s: back online, resumes from 63% |
| verified | 5200 | 95.5% → 99% VERIFYING (~2.9 s) → VERIFIED · SAVED TO D:\FOOTAGE (~3.8 s) |
| history | 3000 | Cursor clicks History: six finished downloads |
| themes | 5000 | Settings: 80s Coral, Night Matte, back to Retro Pink |

Options: `&autoplay=1` (plays all scenes from the chosen one), `&speed=64` (Brutal MB/s; Normal is 40%), `&cursor=0` (no animated cursor), `&help=1` (key help). Keys: ←/→ scenes, 1-8 jump, Space replays.

Stills at exactly 1920x1080: `npx.cmd electron demo/capture.mjs <outDir> paste@3600,verified@5050` (server must be running).
