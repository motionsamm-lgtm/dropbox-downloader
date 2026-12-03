// GOB demo mode: capture stills of every scene at 1920x1080 (marketing only).
//   npm run demo   (in another terminal), then:
//   npx electron demo/capture.mjs <outDir> [scene@ms,scene@ms,...]
// Default: the last frame of each scene (its full duration).
import {app, BrowserWindow} from 'electron';
import * as fs from 'node:fs/promises';
import path from 'node:path';

const [out = 'demo-captures', list] = process.argv.slice(2).filter(a => !a.startsWith('--') && !a.endsWith('capture.mjs'));
const DUR = {empty: 1500, paste: 4200, start: 5200, brutal: 5000, offline: 6000, verified: 5200, history: 3000, themes: 5000};
const shots = list ? list.split(',').map(s => s.split('@')) : Object.entries(DUR).map(([s, ms]) => [s, ms - 150]);
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  await fs.mkdir(out, {recursive: true});
  const w = new BrowserWindow({width: 1920, height: 1080, useContentSize: true, show: false, webPreferences: {offscreen: true, backgroundThrottling: false}});
  w.webContents.setFrameRate(60);
  for (const [scene, ms] of shots) {
    await w.loadURL(`http://127.0.0.1:${process.env.PORT || 4321}/?demo=${scene}`);
    await new Promise(r => setTimeout(r, Number(ms)));
    const img = await w.webContents.capturePage();
    const file = path.join(out, `${scene}@${ms}.png`);
    await fs.writeFile(file, img.toPNG());
    console.log(file, img.getSize());
  }
  app.exit(0);
});
