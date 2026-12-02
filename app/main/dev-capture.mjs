// Development helper (never runs in packaged builds): capture screenshots of
// each screen, theme and window size, and optionally run a script of UI steps.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function captureAll(win, dir) {
  await fs.mkdir(dir, {recursive: true});
  const lines = [];
  win.webContents.on('console-message', e => { lines.push(`${e.level} ${e.message} (${e.sourceId}:${e.lineNumber})`); fs.writeFile(path.join(dir, 'console.txt'), lines.join('\n')).catch(() => {}); });
  await win.webContents.executeJavaScript('location.reload()', true).catch(() => {});
  await delay(1500);
  const js = code => win.webContents.executeJavaScript(code, true);
  const shot = async name => {
    await delay(900);
    const image = await win.webContents.capturePage();
    await fs.writeFile(path.join(dir, `${name}.png`), image.toPNG());
  };
  const only = (process.env.GOB_CAPTURE_ONLY || '').split(',').filter(Boolean);
  const sizes = only.includes('full') ? [['full', null]] : [['980x680', [980, 680]], ['full', null]];
  win.show();
  if (process.env.GOB_CAPTURE_SIZE) { win.unmaximize(); win.setSize(...process.env.GOB_CAPTURE_SIZE.split('x').map(Number)); }
  for (const [label, size] of process.env.GOB_CAPTURE_SIZE ? [] : sizes) {
    if (size) { win.unmaximize(); win.setSize(...size); } else win.maximize();
    for (const theme of ['pink', 'coral', 'matte']) {
      await js(`window.gob.setSettings({theme:'${theme}'}).then(s=>{document.documentElement.dataset.theme=s.theme})`);
      for (const tab of ['downloads', 'history', 'settings']) {
        if (only.length && !only.includes(tab) && !only.includes(theme)) continue;
        await js(`document.querySelector('.navbtn[data-tab="${tab}"]').click()`);
        await shot(`${label}-${theme}-${tab}`);
      }
    }
  }
  if (process.env.GOB_CAPTURE_STEPS) {
    const steps = JSON.parse(await fs.readFile(process.env.GOB_CAPTURE_STEPS, 'utf8'));
    for (const step of steps) {
      if (step.js) await js(step.js);
      if (step.wait) await delay(step.wait);
      if (step.shot) await shot(step.shot);
    }
  }
}
