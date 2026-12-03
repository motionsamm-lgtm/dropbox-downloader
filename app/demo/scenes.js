'use strict';
// GOB demo scenes (marketing only, never packaged). Loaded AFTER the real
// renderer/app.js, so it drives the real UI: real input, real Start button,
// real Brutal toggle, real cards, History and Settings. Scene list and
// timings follow marketing/infomercial/gob-screens.html.
//
//   ?demo=<scene>   empty | paste | start | brutal | offline | verified | history | themes
//   ?autoplay=1     plays every scene in order (with ?demo, starts there)
//   ?speed=64       Brutal MB/s shown (Normal = 40% of it)
//   ?cursor=0       hide the animated cursor;  ?help=1 shows the key help
// Keys: Right/Left next/previous, 1-8 jump, Space replay, H help.
(() => {
  const D = window.GOBDEMO;
  const Q = new URLSearchParams(location.search);
  const {MB, GB, LINK} = D;
  const BRUTAL = (+Q.get('speed') || 64) * MB, NORMAL = Math.round(BRUTAL * 0.4 / MB * 10) / 10 * MB;
  const TOTAL = 48.2 * GB;
  const DUR = {empty: 1500, paste: 4200, start: 5200, brutal: 5000, offline: 6000, verified: 5200, history: 3000, themes: 5000};
  const ORDER = Object.keys(DUR);

  // 47 camera files, sizes add up to 48.2 GB.
  const names = [
    ...Array.from({length: 18}, (_, i) => `A-CAM/C00${42 + i}.MP4`),
    ...Array.from({length: 16}, (_, i) => `B-CAM/C0${101 + i}.MP4`),
    ...Array.from({length: 8}, (_, i) => `DRONE/DJI_000${i + 1}.MP4`.replace('000', i + 1 >= 10 ? '00' : '000')),
    ...Array.from({length: 5}, (_, i) => `AUDIO/Zoom_Day${i + 1}.wav`)
  ];
  const weights = names.map((n, i) => n.endsWith('.wav') ? 0.12 : 0.8 + ((i * 37) % 10) / 10);
  const wsum = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map(w => Math.round(w / wsum * TOTAL));

  // ---- cursor ---------------------------------------------------------------
  const cursor = document.createElement('div');
  cursor.id = 'demoCursor';
  cursor.innerHTML = '<svg width="34" height="40" viewBox="0 0 34 40"><path d="M3 2l26 19-12 2.4 7 13.6-5.6 2.8-7-13.6L3 33z" fill="#FFF8F2" stroke="#1E1A1D" stroke-width="3" stroke-linejoin="round"/></svg><i></i>';
  cursor.hidden = Q.get('cursor') === '0';
  document.body.append(cursor);
  const help = document.createElement('div');
  help.id = 'demoHelp';
  help.hidden = Q.get('help') !== '1';
  document.body.append(help);

  let timers = [], tick = 0, frame = 0, job = null;
  const later = (ms, fn) => timers.push(setTimeout(fn, ms));
  const at = (sel, dx = 0, dy = 0) => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    return r ? [r.left + r.width / 2 + dx, r.top + r.height / 2 + dy] : [1500, 1000];
  };
  const moveTo = (x, y) => { cursor.style.transform = `translate(${x}px,${y}px)`; };
  // Glide to an element, press, then click it for real (950 ms total).
  const clickOn = (sel, {dx = 0, dy = 0, then} = {}) => {
    moveTo(...at(sel, dx, dy));
    later(950, () => {
      cursor.classList.add('click');
      later(160, () => cursor.classList.remove('click'));
      document.querySelector(sel)?.click();
      then?.();
    });
  };

  // ---- fake job -------------------------------------------------------------
  function makeJob({pct = 0, brutal = false, status = 'Downloading'} = {}) {
    const now = new Date().toISOString();
    const j = {
      id: 'demo-brand-reel-0000-0000-000000000001', name: 'Brand Reel Footage', kind: 'folder', provider: 'dropbox', link: LINK,
      status, running: status !== 'Completed', brutal, fileCount: names.length, folderOutput: 'folder', destination: D.settings.saveFolder,
      created: now, updated: now, completedFiles: 0, failedFiles: 0,
      metrics: {done: pct / 100 * TOTAL, total: TOTAL, speed: 0, connections: 0}, children: []
    };
    job = {j, pct, target: brutal ? BRUTAL : NORMAL, rate: 0.06, paused: false, done: status === 'Completed'};
    fillChildren();
    return j;
  }
  function fillChildren() {
    const {j, pct} = job;
    const k = pct / 100 * (names.length + 3);
    j.children = names.map((name, i) => {
      const f = job.done ? 1 : Math.max(0, Math.min(1, k - i));
      return {id: `c${i}`, name, size: sizes[i], done: Math.round(f * sizes[i]), status: f >= 1 ? 'Completed' : f > 0 ? 'Downloading' : 'Queued', message: ''};
    });
    j.completedFiles = j.children.filter(c => c.status === 'Completed').length;
  }
  // Speed eases toward its target with a little jitter, progress follows.
  function loop() {
    let last = performance.now(), sent = 0;
    const step = t => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      if (job && !job.done) {
        const m = job.j.metrics;
        if (!job.paused) {
          m.speed += (job.target * (0.94 + Math.random() * 0.08) - m.speed) * Math.min(1, dt * 2.2);
          job.pct = Math.min(100, job.pct + m.speed / MB * dt * job.rate);
        } else m.speed += (0 - m.speed) * Math.min(1, dt * 6);
        m.done = job.pct / 100 * TOTAL;
        m.connections = job.paused ? 0 : job.target === BRUTAL ? 16 : 8;
        job.j.updated = new Date().toISOString();
        fillChildren();
        if (t - sent > 100) {   // ~10 updates a second
          sent = t; D.pushJobs();
          // Keep the files that are downloading in view in the real file list.
          const box = document.querySelector('.job .kids'), first = job.j.children.findIndex(c => c.status !== 'Completed');
          const row = box?.children[Math.max(0, first - 2)];
          if (row && !job.done) box.scrollTop += (row.offsetTop - box.offsetTop - box.scrollTop) * 0.25;
        }
        job.onTick?.();
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  function history() {
    const day = n => new Date(Date.now() - n * 86400000).toISOString();
    const done = (name, gb, files, n, provider = 'dropbox') => ({id: `h-${name}`, name, kind: files ? 'folder' : 'file', provider, status: 'Completed', running: false,
      fileCount: files, folderOutput: 'folder', destination: 'D:\\Footage', created: day(n), updated: day(n), finished: day(n), metrics: {done: gb * GB, total: gb * GB, speed: 0, connections: 0}});
    return [
      done('Brand Reel Footage', 48.2, 47, 0),
      done('Wedding_Highlights_FINAL.mov', 12.6, 0, 1),
      done('Client Selects - Day 2', 21.4, 18, 2),
      done('Drone Plates 4K', 9.8, 12, 4),
      done('Podcast Ep 41 - Multicam', 33.1, 6, 6),
      done('Color Grade LUT Pack.zip', 0.4, 0, 9)
    ];
  }

  // ---- scenes ---------------------------------------------------------------
  function base({tab = 'downloads', link = '', jobs = []} = {}) {
    timers.forEach(clearTimeout); timers = [];
    job = null; D.onStart = null;
    D.jobs = jobs;
    D.settings.theme = 'pink';
    state.settings = {...D.settings};
    state.link = link; state.err = ''; state.brutal = false; state.zip = false; state.more = false;
    state.open.clear(); state.session.clear(); state.kids.clear();
    state.tab = tab;
    document.querySelector('#toasts').replaceChildren();
    document.querySelector('#netNote').hidden = true;
    applyTheme();
    renderTab();
    D.pushJobs();
    moveTo(1500, 1000);
  }
  const show = j => { D.jobs = [j]; state.session.add(j.id); state.open.add(j.id); D.pushJobs(); };

  const SCENES = {
    empty() { base(); },
    paste() {
      base();
      clickOn('#link', {dx: -300});
      later(1000, () => {
        const input = document.querySelector('#link');
        input.focus();
        let i = 0;
        const t = setInterval(() => {
          i = Math.min(LINK.length, i + 3);
          input.value = LINK.slice(0, i);
          input.dispatchEvent(new Event('input', {bubbles: true}));   // the real handler: state + chip
          if (i >= LINK.length) clearInterval(t);
        }, 28);
        timers.push(t);
      });
    },
    start() {
      base({link: LINK});
      D.onStart = input => { const j = makeJob({brutal: input.brutal}); job.rate = 0.035; return j; };
      clickOn('#startBtn', {then: () => later(1100, () => document.querySelector('.job .linkbtn')?.click())});
    },
    brutal() {
      base({link: LINK});
      show(makeJob({pct: 18}));
      job.rate = 0.03; job.j.metrics.speed = NORMAL;
      clickOn('#brutal .track', {then: () => { job.target = BRUTAL; job.j.brutal = true; }});
    },
    offline() {
      base({link: LINK});
      state.brutal = true; renderTab();
      show(makeJob({pct: 61.6, brutal: true}));
      job.rate = 0.025; job.j.metrics.speed = BRUTAL;
      later(900, () => {
        job.paused = true; job.pct = 63;
        Object.assign(job.j, {status: 'Paused', running: false, message: 'Offline. Progress is saved.'});
        D.emit({type: 'network', online: false});
        D.pushJobs();
      });
      later(3200, () => {
        job.paused = false;
        Object.assign(job.j, {status: 'Downloading', running: true, message: ''});
        D.emit({type: 'network', online: true});
        D.pushJobs();
      });
    },
    verified() {
      base({link: LINK});
      state.brutal = true; renderTab();
      show(makeJob({pct: 95.5, brutal: true}));
      job.rate = 0.02; job.j.metrics.speed = BRUTAL;   // 99% at ~2.9 s, VERIFIED at ~3.8 s
      job.onTick = () => {
        if (job.pct < 99 || job.held) return;
        job.held = true; job.paused = true; job.pct = 99;
        Object.assign(job.j, {status: 'Verifying', message: 'Checking every file…'});
        D.pushJobs();
        later(900, () => {
          job.done = true; job.pct = 100; fillChildren();
          Object.assign(job.j, {status: 'Completed', running: false, finished: new Date().toISOString(), message: `All ${names.length} files verified and saved.`,
            metrics: {done: TOTAL, total: TOTAL, speed: 0, connections: 0}});
          D.pushJobs();
        });
      };
    },
    history() {
      base({jobs: history()});
      clickOn('.navbtn[data-tab="history"]');
    },
    themes() {
      base({tab: 'settings'});
      ['coral', 'matte', 'pink'].forEach((k, i) => later(i * 1300, () => clickOn(`.theme[data-key="${k}"]`)));
    }
  };

  let cur = Math.max(0, ORDER.indexOf(Q.get('demo') || 'empty'));
  function go(i) {
    cur = (i + ORDER.length) % ORDER.length;
    help.textContent = `demo: ${ORDER[cur]} · ←/→ scenes · 1-8 jump · space replay · H help`;
    document.documentElement.dataset.demoScene = ORDER[cur];
    SCENES[ORDER[cur]]();
  }
  window.GOB = {go: name => go(ORDER.indexOf(name)), scenes: ORDER, durations: DUR};
  addEventListener('keydown', e => {
    if (e.target.matches?.('input')) return;
    if (e.key === 'ArrowRight') go(cur + 1);
    else if (e.key === 'ArrowLeft') go(cur - 1);
    else if (e.key === ' ') { e.preventDefault(); go(cur); }
    else if (/^[1-8]$/.test(e.key)) go(+e.key - 1);
    else if (e.key.toLowerCase() === 'h') help.hidden = !help.hidden;
  });

  // The real app's init() is async; wait for its first render.
  const ready = () => document.querySelector('#main .screen') ? start() : setTimeout(ready, 30);
  function start() {
    loop();
    if (Q.get('autoplay')) {
      const runFrom = i => { go(i); if (i < ORDER.length - 1) setTimeout(() => runFrom(i + 1), DUR[ORDER[i]]); };
      runFrom(cur);
    } else go(cur);
  }
  ready();
})();
