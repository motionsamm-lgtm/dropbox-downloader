'use strict';
// GOB demo mode (marketing only, never packaged: electron-builder ships
// main/, preload/ and renderer/ only). Loaded BEFORE the real renderer/app.js
// by scripts/demo-server.mjs. It stands in for the preload bridge
// (window.gob) with fake jobs, so the real UI runs with no network and no
// Electron.
(() => {
  const MB = 1024 * 1024, GB = MB * 1024;
  const listeners = [];
  const clone = o => JSON.parse(JSON.stringify(o));
  const LINK = 'https://www.dropbox.com/scl/fo/7k2x9q/Brand_Reel_Footage?dl=0';
  const D = window.GOBDEMO = {
    MB, GB, LINK,
    jobs: [],
    settings: {
      theme: 'pink', saveFolder: 'D:\\Footage', connections: 8, parallelJobs: 2, folderFiles: 3, brutalDefault: false,
      notifyFinish: true, notifyFail: true, keepAwake: true, launchAtStartup: false, reducedMotion: false, experimentalDrive: false
    },
    onStart: null,   // scenes set this: input -> job
    emit(event) { for (const fn of listeners) fn(clone(event)); },
    pushJobs() { D.emit({type: 'jobs', jobs: D.jobs}); },
    job: id => D.jobs.find(j => j.id === id)
  };
  const ok = v => Promise.resolve(clone(v === undefined ? null : v));
  const isPrefix = t => LINK.startsWith(t) || t.startsWith(LINK);
  window.gob = {
    info: () => ok({version: '2.0.0', platform: 'win32', dataDir: 'C:\\Users\\You\\AppData\\Local\\GOB', online: true, aria: true, oldData: false, driveEnabled: false, driveForcedByEnv: false}),
    settings: () => ok(D.settings),
    setSettings: patch => { Object.assign(D.settings, patch); return ok(D.settings); },
    jobs: () => ok(D.jobs),
    start: input => { const j = D.onStart?.(input); if (j) { D.jobs.unshift(j); D.pushJobs(); } return ok(j?.id || ''); },
    pause: id => { const j = D.job(id); if (j) { j.status = 'Paused'; j.running = false; D.pushJobs(); } return ok(); },
    resume: id => { const j = D.job(id); if (j) { j.status = 'Downloading'; j.running = true; D.pushJobs(); } return ok(); },
    retry: () => ok(), pauseAll: () => ok(), resumeAll: () => ok(),
    details: id => ok(D.job(id)?.children || []),
    remove: id => { D.jobs = D.jobs.filter(j => j.id !== id); D.pushJobs(); return ok(); },
    again: () => ok(''), openFile: () => ok(), reveal: () => ok(), openLog: () => ok(),
    chooseFolder: () => ok(null),
    // Real rules for full links; while the demo link is being typed, stay
    // quiet (no half-typed error flashes).
    detect: text => {
      const t = String(text || '').trim();
      if (/^https:\/\/www\.dropbox\.com\/scl\/fo\/[^/]+\/[^?]+/.test(t)) return ok({provider: 'dropbox', folder: true, label: 'Dropbox folder'});
      if (!t || isPrefix(t)) return ok(null);
      return ok({error: 'That doesn’t look like a Dropbox link.'});
    },
    clipboardLink: () => ok(''), urlFromShortcut: () => ok(''),
    checkUpdate: () => ok({message: 'GOB is up to date.'}), installUpdate: () => ok(), updateState: () => ok({message: 'GOB is up to date.'}),
    openData: () => ok(), openOldData: () => ok(), countPartials: () => ok(0), clearPartials: () => ok(0),
    minimize: () => ok(), maximize: () => ok(false), close: () => ok(),
    on: fn => { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); }
  };
})();
