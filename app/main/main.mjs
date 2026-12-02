// GOB 2.0 Electron main process: frameless retro window, tray, single
// instance, narrow validated IPC, sleep/network handling, notifications,
// taskbar progress, keep-awake and the GitHub updater.
import {app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, powerSaveBlocker, safeStorage, session, shell, Tray} from 'electron';
import {spawn} from 'node:child_process';
import * as fs from 'node:fs/promises';
import {existsSync, readFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Aria2} from './engine/aria2.mjs';
import {detectLink, Engine} from './engine/downloader.mjs';
import {readJson, writeJsonAtomic} from './engine/store.mjs';
import {DownloadError, fileInfo} from './engine/util.mjs';
import {checkUpdate, downloadUpdate, platformKey} from './updates.mjs';
import {createGoogleSession} from './google-session.mjs';

const here = import.meta.dirname;
const appRoot = path.join(here, '..');
const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const smokeTest = process.argv.includes('--smoke-test');

// ---- paths -------------------------------------------------------------
const devDataDir = !app.isPackaged && process.env.GOB_DATA_DIR;
const dataDir = devDataDir ? process.env.GOB_DATA_DIR : isWin
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'GOB')
  : path.join(os.homedir(), 'Library', 'Application Support', 'GOB');
const oldDataDir = isWin
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'DropboxDownloader')
  : path.join(os.homedir(), 'Library', 'Application Support', 'Dropbox Downloader Mac');
app.setPath('userData', path.join(dataDir, 'electron'));
// Dev runs (electron.exe) get their own ID so Windows never caches the Electron
// icon for the real app's taskbar button.
app.setAppUserModelId(app.isPackaged ? 'GOB.GrabOurBytes' : 'GOB.GrabOurBytes.Dev');

if (!smokeTest && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const resourcePath = (...parts) => app.isPackaged ? path.join(process.resourcesPath, ...parts) : path.join(appRoot, 'resources', ...parts);
const ariaBinary = app.isPackaged
  ? resourcePath('bin', isWin ? 'aria2c.exe' : 'aria2c')
  : path.join(appRoot, 'resources', 'bin', isWin ? 'win' : `mac-${process.arch}`, isWin ? 'aria2c.exe' : 'aria2c');

function driveKey() {
  if (process.env.GOB_DRIVE_API_KEY) return process.env.GOB_DRIVE_API_KEY;
  try { return JSON.parse(readFileSync(path.join(here, 'build-config.json'), 'utf8')).driveApiKey || ''; } catch { return ''; }
}

// ---- settings ----------------------------------------------------------
const defaults = {
  theme: 'pink', connections: 8, parallelJobs: 2, folderFiles: 3, brutalDefault: false,
  saveFolder: '', notifyFinish: true, notifyFail: true, keepAwake: true, launchAtStartup: false,
  oldDataNoteSeen: false, reducedMotion: false,
  // Google Drive is hidden until the Drive lab passes (docs/DRIVE-LAB.md).
  // Sam's hidden toggle: Settings > About, click the version 7 times.
  experimentalDrive: false
};
let settings = {...defaults};
const settingsFile = path.join(dataDir, 'settings.json');
const validators = {
  theme: v => ['pink', 'coral', 'matte'].includes(v),
  connections: v => Number.isInteger(v) && v >= 1 && v <= 16,
  parallelJobs: v => Number.isInteger(v) && v >= 1 && v <= 4,
  folderFiles: v => Number.isInteger(v) && v >= 1 && v <= 6,
  brutalDefault: v => typeof v === 'boolean', notifyFinish: v => typeof v === 'boolean', notifyFail: v => typeof v === 'boolean',
  keepAwake: v => typeof v === 'boolean', launchAtStartup: v => typeof v === 'boolean', oldDataNoteSeen: v => typeof v === 'boolean',
  reducedMotion: v => typeof v === 'boolean', experimentalDrive: v => typeof v === 'boolean',
  saveFolder: v => typeof v === 'string' && v.length < 1024 && (v === '' || path.isAbsolute(v))
};
async function saveSettings() { await writeJsonAtomic(settingsFile, settings); }
const DRIVE_SOON = 'Google Drive support is coming soon.';
const driveEnabled = () => process.env.GOB_EXPERIMENTAL_DRIVE === '1' || settings.experimentalDrive === true;
const isDrive = d => d?.provider === 'google-drive';
// With the flag off, Drive links are recognised only to say "coming soon".
const detectAllowed = text => {
  const d = detectLink(text);
  return isDrive(d) && !driveEnabled() ? {...d, error: DRIVE_SOON, comingSoon: true} : d;
};
const assertDriveAllowed = j => { if (j?.provider === 'google-drive' && !driveEnabled()) throw new DownloadError(DRIVE_SOON); };

// ---- state -------------------------------------------------------------
let win = null, tray = null, engine = null, aria = null, quitting = false, blocker = null;
let google;
let update = {available: false, version: '', checking: false, message: '', progress: 0};
let pendingUpdate = null;
let lastJobs = [];
const send = (type, payload = {}) => { if (win && !win.isDestroyed()) win.webContents.send('gob:event', {type, ...payload}); };

function appIcon() {
  const file = resourcePath('icons', isWin ? 'GOB.ico' : 'GOB.png');
  return existsSync(file) ? nativeImage.createFromPath(file) : nativeImage.createEmpty();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 860, minWidth: 980, minHeight: 680, frame: false, show: false,
    backgroundColor: settings.theme === 'coral' ? '#FF5A4E' : settings.theme === 'matte' ? '#2A2629' : '#FF8AD8',
    title: 'GOB', icon: appIcon(), ...(isMac ? {titleBarStyle: 'hidden', trafficLightPosition: {x: -100, y: -100}} : {}),
    webPreferences: {
      preload: path.join(appRoot, 'preload', 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true,
      spellcheck: false, devTools: !app.isPackaged
    }
  });
  win.removeMenu();
  win.loadFile(path.join(appRoot, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (!smokeTest) win.show(); });
  win.on('maximize', () => send('window', {maximized: true}));
  win.on('unmaximize', () => send('window', {maximized: false}));
  win.on('restore', () => send('window', {restored: true}));
  win.on('focus', () => send('window', {focused: true}));
  win.on('close', event => {
    if (quitting) return;
    if (engine?.activeCount()) {
      // Keep downloading in the tray instead of stopping transfers.
      event.preventDefault();
      win.hide();
      if (!settings.trayNoteShown) {
        settings.trayNoteShown = true;
        saveSettings().catch(() => {});
        notify('GOB is still downloading', 'GOB keeps going in the tray. Use the tray icon to show it or quit.');
      }
    }
  });
  win.on('closed', () => { win = null; if (!engine?.activeCount()) app.quit(); });
  // Never navigate away or open new windows from the renderer.
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
}

function showWindow() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray() {
  // tray.png is 16 px; Electron picks tray@2x.png (32 px) on high-DPI screens.
  const file = resourcePath('icons', 'tray.png');
  const image = existsSync(file) ? nativeImage.createFromPath(file) : appIcon().resize({width: 16, height: 16});
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
  tray.setToolTip('GOB');
  tray.setContextMenu(Menu.buildFromTemplate([
    {label: 'Show GOB', click: showWindow},
    {label: 'Pause all', click: () => engine?.pauseAll()},
    {type: 'separator'},
    {label: 'Quit', click: () => { quitting = true; app.quit(); }}
  ]));
  tray.on('click', showWindow);
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({title, body: String(body).slice(0, 240), icon: appIcon()});
  n.on('click', showWindow);
  n.show();
}

function onEngineEvent(event) {
  if (event.type === 'jobs') {
    lastJobs = event.jobs;
    send('jobs', {jobs: event.jobs});
    const running = event.jobs.filter(j => j.running);
    if (win && !win.isDestroyed()) {
      const total = running.reduce((s, j) => s + (j.metrics?.total || 0), 0);
      const done = running.reduce((s, j) => s + (j.metrics?.done || 0), 0);
      win.setProgressBar(running.length && total ? Math.min(1, done / total) : -1);
    }
    tray?.setToolTip(running.length ? `GOB · ${running.length} downloading` : 'GOB');
    const wantAwake = running.length > 0 && settings.keepAwake;
    if (wantAwake && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
    if (!wantAwake && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
  } else if (event.type === 'notify') notify(event.title, event.body);
}

// ---- network & sleep ----------------------------------------------------
let online = true, asleep = false;
function watchPower() {
  powerMonitor.on('suspend', () => { asleep = true; engine?.hold('sleep'); });
  powerMonitor.on('resume', () => {
    asleep = false;
    setTimeout(() => { if (net.isOnline()) engine?.release(); }, 3000);
  });
  setInterval(() => {
    const now = net.isOnline();
    if (now === online) return;
    online = now;
    if (!now) engine?.hold('offline');
    else if (!asleep) setTimeout(() => engine?.release(), 2000);
    send('network', {online: now});
  }, 5000).unref();
}

// ---- updates ------------------------------------------------------------
async function runUpdateCheck(manual = false) {
  const key = platformKey();
  if (!key) return;
  update = {...update, checking: true, message: manual ? 'Checking for updates…' : update.message};
  send('update', {update});
  try {
    pendingUpdate = await checkUpdate(key, app.getVersion());
    update = {...update, checking: false, available: Boolean(pendingUpdate), version: pendingUpdate?.version || '',
      message: pendingUpdate ? `GOB ${pendingUpdate.version} is available.` : `GOB ${app.getVersion()} is up to date.`};
  } catch {
    update = {...update, checking: false, message: manual ? 'Could not check for updates. Check your connection.' : update.message};
  }
  send('update', {update});
}

async function installUpdate() {
  if (!pendingUpdate) return runUpdateCheck(true);
  if (engine.activeCount()) throw new DownloadError('Pause or finish your downloads before updating GOB.');
  update = {...update, message: 'Downloading and checking the update…', progress: 0};
  send('update', {update});
  const file = await downloadUpdate(pendingUpdate, path.join(dataDir, 'updates'), fetch, p => {
    update.progress = p;
    send('update', {update});
  });
  update.message = 'Installing… GOB will reopen.';
  send('update', {update});
  if (isWin) {
    // Same Inno Setup flow as 1.2.4: the installer waits for this process to
    // exit, upgrades in place and reopens GOB.
    spawn(file, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/GOBWAITPID=${process.pid}`], {detached: true, stdio: 'ignore'}).unref();
  } else {
    const bundle = path.resolve(process.execPath, '..', '..', '..');
    spawn('/bin/bash', [resourcePath('install-update-mac.sh'), file, bundle, String(process.pid)], {detached: true, stdio: 'ignore'}).unref();
  }
  quitting = true;
  setTimeout(() => app.quit(), 300);
}

// ---- IPC ----------------------------------------------------------------
const str = (v, max = 4096) => typeof v === 'string' && v.length <= max;
const idOk = v => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v);
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.senderFrame?.url && !event.senderFrame.url.startsWith('file://')) throw new Error('Blocked.');
    try { return {ok: true, value: await fn(...args)}; }
    catch (error) { return {ok: false, error: error instanceof DownloadError || error?.kind ? error.message : (error?.message || 'Something went wrong.')}; }
  });
}
const job = id => {
  if (!idOk(id) || !engine.jobs.has(id)) throw new DownloadError('That download is no longer in the list.');
  return engine.jobs.get(id);
};

function registerIpc() {
  handle('app:info', async () => ({
    version: app.getVersion(), platform: process.platform, dataDir,
    oldData: !settings.oldDataNoteSeen && Boolean(await fileInfo(oldDataDir)), driveReady: Boolean(driveKey()), driveEnabled: driveEnabled(), driveForcedByEnv: process.env.GOB_EXPERIMENTAL_DRIVE === '1',
    aria: Boolean(await fileInfo(ariaBinary)), online: net.isOnline()
  }));
  handle('settings:get', async () => settings);
  handle('settings:set', async patch => {
    if (!patch || typeof patch !== 'object') throw new DownloadError('Invalid settings.');
    for (const [k, v] of Object.entries(patch)) {
      if (!validators[k]?.(v)) throw new DownloadError(`Invalid value for ${k}.`);
      settings[k] = v;
    }
    if ('launchAtStartup' in patch) app.setLoginItemSettings({openAtLogin: settings.launchAtStartup});
    if ('theme' in patch && win) win.setBackgroundColor(settings.theme === 'coral' ? '#FF5A4E' : settings.theme === 'matte' ? '#2A2629' : '#FF8AD8');
    await saveSettings();
    if ('parallelJobs' in patch || 'experimentalDrive' in patch) engine.pump();
    onEngineEvent({type: 'jobs', jobs: engine.snapshot()});
    return settings;
  });
  handle('jobs:list', async () => engine.snapshot());
  handle('jobs:start', async input => {
    if (!input || !str(input.link) || !str(input.destination, 1024)) throw new DownloadError(driveEnabled() ? 'Paste a Dropbox or Google Drive link first.' : 'Paste a Dropbox link first.');
    const detected = detectAllowed(input.link);
    if (detected?.comingSoon) throw new DownloadError(DRIVE_SOON);
    const clean = {
      link: input.link, destination: input.destination, name: str(input.name, 300) ? input.name : '',
      brutal: input.brutal === true, folderOutput: input.folderOutput === 'zip' ? 'zip' : 'folder', subfolder: input.subfolder === true,
      onePass: input.onePass === true, checksum: str(input.checksum, 100) ? input.checksum : '',
      connections: Number.isInteger(input.connections) && input.connections >= 1 && input.connections <= 16 ? input.connections : null,
      speedCap: Number.isFinite(input.speedCap) && input.speedCap >= 0 && input.speedCap <= 9999 ? input.speedCap : 0
    };
    return engine.start(clean);
  });
  handle('jobs:pause', async id => { job(id); await engine.pause(id); });
  handle('jobs:resume', async id => { assertDriveAllowed(job(id)); await engine.resume(id); });
  handle('jobs:retry', async id => { assertDriveAllowed(job(id)); await engine.retryFailed(id); });
  handle('jobs:pauseAll', async () => engine.pauseAll());
  handle('jobs:resumeAll', async () => engine.resumeAll());
  handle('jobs:details', async id => { job(id); return engine.details(id); });
  handle('jobs:remove', async (id, deleteFiles) => { job(id); await engine.remove(id, {deleteFiles: deleteFiles === true}); });
  handle('jobs:again', async id => {
    const j = job(id);
    assertDriveAllowed(j);
    const parsed = path.parse(j.name);
    let name = j.name;
    for (let n = 2; await fileInfo(path.join(j.destination, name)) || (j.kind === 'folder' && j.folderOutput === 'zip' && await fileInfo(path.join(j.destination, `${path.parse(name).name} (GOB files)`))); n++) {
      name = `${parsed.name} (${n})${parsed.ext}`;
    }
    return engine.start({link: j.link, destination: j.destination, name, brutal: j.brutal, folderOutput: j.folderOutput, onePass: j.onePass, connections: j.connections, speedCap: j.speedCap});
  });
  handle('files:open', async id => {
    const j = job(id);
    if (j.status !== 'Completed') throw new DownloadError('This download is not finished yet.');
    const target = j.kind === 'folder' && j.folderOutput !== 'zip' ? j.target : j.target;
    if (!await fileInfo(target)) throw new DownloadError('The downloaded file was moved or deleted.');
    const error = await shell.openPath(target);
    if (error) throw new DownloadError('No app is set up to open this file.');
  });
  handle('files:reveal', async id => {
    const j = job(id);
    for (const p of [j.target, j.folderRoot, j.partial, j.destination]) {
      if (p && await fileInfo(p)) { shell.showItemInFolder(p); return; }
    }
    throw new DownloadError('The save folder is no longer available.');
  });
  handle('files:log', async id => {
    job(id);
    const log = path.join(dataDir, 'jobs', id, 'download.log.txt');
    if (!await fileInfo(log)) throw new DownloadError('This download has no log yet.');
    await shell.openPath(log);
  });
  handle('dialog:folder', async current => {
    const result = await dialog.showOpenDialog(win, {title: 'Choose where GOB saves downloads', properties: ['openDirectory', 'createDirectory'], defaultPath: str(current, 1024) && current ? current : app.getPath('downloads')});
    return result.canceled ? '' : result.filePaths[0];
  });
  // Drive lab: "Use my Google login" (only while Google Drive is switched on).
  const needDrive = () => { if (!driveEnabled()) throw new DownloadError(DRIVE_SOON); };
  handle('google:status', async () => google.status());
  handle('google:signIn', async () => { needDrive(); return google.signIn(win); });
  handle('google:signOut', async () => google.signOut());
  handle('google:importCookies', async () => {
    needDrive();
    const pick = await dialog.showOpenDialog(win, {title: 'Import Google cookies (cookies.txt)', properties: ['openFile'], filters: [{name: 'cookies.txt', extensions: ['txt']}]});
    if (pick.canceled || !pick.filePaths[0]) return google.status();
    const info = await fs.stat(pick.filePaths[0]);
    if (info.size > 2 * 1024 * 1024) throw new DownloadError('That file is too big to be a cookies.txt file.');
    return google.importCookiesTxt(await fs.readFile(pick.filePaths[0], 'utf8'));
  });
  handle('link:detect', async text => str(text) ? detectAllowed(text) : null);
  handle('clipboard:link', async () => {
    const text = clipboard.readText().trim();
    if (!str(text) || /\s/.test(text)) return '';
    const d = detectAllowed(text);
    return d && !d.error ? text : '';
  });
  handle('drop:urlfile', async file => {
    if (!str(file, 1024) || !/\.url$/i.test(file)) throw new DownloadError('Drop a link or a .url shortcut.');
    const info = await fileInfo(file);
    if (!info?.isFile() || info.size > 65536) throw new DownloadError('That shortcut could not be read.');
    const m = /^URL=(.+)$/mi.exec(await fs.readFile(file, 'utf8'));
    if (!m) throw new DownloadError('That shortcut has no web address.');
    return m[1].trim();
  });
  handle('update:check', async () => { await runUpdateCheck(true); return update; });
  handle('update:install', async () => installUpdate());
  handle('update:state', async () => update);
  handle('data:open', async () => { await fs.mkdir(dataDir, {recursive: true}); await shell.openPath(dataDir); });
  handle('data:openOld', async () => { if (await fileInfo(oldDataDir)) await shell.openPath(oldDataDir); });
  handle('partials:list', async () => (await engine.leftoverPartials()).length);
  handle('partials:clear', async () => {
    const files = await engine.leftoverPartials();
    for (const file of files) await shell.trashItem(file).catch(() => {});
    return files.length;
  });
  handle('window:minimize', async () => win?.minimize());
  handle('window:maximize', async () => { if (!win) return false; if (win.isMaximized()) win.unmaximize(); else win.maximize(); return win.isMaximized(); });
  handle('window:close', async () => win?.close());
}

// ---- startup ------------------------------------------------------------
app.on('second-instance', () => showWindow());
app.on('activate', () => showWindow());
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (!engine?.activeCount() || quitting) app.quit(); });
app.on('will-quit', event => {
  if (app.gobStopped) return;
  event.preventDefault();
  (async () => {
    try { await engine?.shutdown(); } catch {}
    try { await aria?.stop(); } catch {}
    app.gobStopped = true;
    app.quit();
  })();
});

app.whenReady().then(async () => {
  await fs.mkdir(dataDir, {recursive: true});
  settings = {...defaults, ...(await readJson(settingsFile, {}))};
  if (!settings.saveFolder) settings.saveFolder = app.getPath('downloads');
  aria = new Aria2({binary: ariaBinary});
  google = createGoogleSession({file: path.join(dataDir, 'google-session.bin'), safeStorage, session, BrowserWindow});
  await google.load();
  engine = new Engine({
    dataDir, aria, emit: onEngineEvent, trash: file => shell.trashItem(file), settings: () => settings,
    driveApiKey: driveKey(), version: `GOB ${app.getVersion()}`, online: () => net.isOnline(),
    // Queued Drive jobs wait while Google Drive is switched off.
    canRun: j => j.provider !== 'google-drive' || driveEnabled(),
    // Drive lab: the user's own Google cookies, only while Drive is on.
    driveCookies: url => driveEnabled() ? google.cookiesFor(url) : '',
    // Drive lab, dev builds with a lab data folder only.
    labDeleteVerified: !app.isPackaged && Boolean(devDataDir) && process.env.GOB_LAB_DELETE_VERIFIED === '1'
  });
  registerIpc();
  await engine.load();
  createWindow();
  if (smokeTest) {
    win.webContents.once('did-finish-load', async () => {
      const ok = await win.webContents.executeJavaScript('Boolean(document.querySelector("#app") && window.gob)').catch(() => false);
      let ariaOk = false;
      try { await aria.start(); ariaOk = true; } catch {}
      process.stdout.write(`GOB smoke test: ui=${ok} aria2=${ariaOk}\n`);
      app.exit(ok && ariaOk ? 0 : 1);
    });
    return;
  }
  if (!app.isPackaged && process.env.GOB_LAB_RUN && devDataDir) {
    const {runLab} = await import('./lab-runner.mjs');
    runLab({engine, google, file: process.env.GOB_LAB_RUN, exit: () => app.exit(0)});
    return;
  }
  if (!app.isPackaged && process.env.GOB_CAPTURE_DIR) {
    // Dev-only UI check: screenshot every screen in every theme at the
    // minimum window size and full screen (build plan 8.6).
    const {captureAll} = await import('./dev-capture.mjs');
    win.webContents.once('did-finish-load', () => captureAll(win, process.env.GOB_CAPTURE_DIR).finally(() => app.exit(0)));
    return;
  }
  createTray();
  watchPower();
  engine.pump();
  setTimeout(() => runUpdateCheck(false), 8000);
  setInterval(() => runUpdateCheck(false), 3600000).unref();
  // Drive lab: keep the user's Google login fresh while Drive jobs run.
  let googleRefreshed = 0;
  setInterval(async () => {
    if (!driveEnabled() || !google.status().signedIn || Date.now() - googleRefreshed < 30 * 60000) return;
    if (![...engine.jobs.values()].some(j => j.provider === 'google-drive' && engine.running.has(j.id))) return;
    googleRefreshed = Date.now();
    await google.refresh().catch(() => {});
  }, 60000).unref();
});
