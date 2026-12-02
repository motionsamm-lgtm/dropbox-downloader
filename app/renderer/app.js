'use strict';
// GOB 2.0 renderer. Plain DOM, no framework. All data from main goes
// through textContent (never innerHTML) so file names cannot inject markup.
const api = window.gob;
const $ = sel => document.querySelector(sel);
const main = $('#main');

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const svgX = () => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('width', '12'); s.setAttribute('height', '12'); s.setAttribute('viewBox', '0 0 12 12'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M3 3l6 6M9 3l-6 6'); p.setAttribute('stroke', '#1E1A1D'); p.setAttribute('stroke-width', '2'); p.setAttribute('stroke-linecap', 'round');
  s.append(p);
  return s;
};

// ---- state -------------------------------------------------------------
const state = {
  tab: 'downloads', jobs: [], settings: {}, info: {}, update: {},
  link: '', detect: null, err: '', brutal: false, zip: false, more: false, busy: false,
  adv: {name: '', subfolder: false, connections: '', speedCap: '', checksum: '', onePass: false},
  open: new Set(), kids: new Map(), session: new Set(), search: '', offeredClip: '', partials: null
};

// ---- formatting --------------------------------------------------------
const GB = 1024 ** 3, MB = 1024 ** 2;
const size = n => !n ? '0 MB' : n >= GB ? `${(n / GB).toFixed(1)} GB` : n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const speed = n => `${(n / MB).toFixed(1)} MB/S`;
const eta = (left, rate) => {
  if (!rate) return '';
  const s = Math.round(left / rate);
  if (s < 60) return `${Math.max(1, s)} SEC LEFT`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} MIN LEFT` : `${Math.floor(m / 60)} H ${m % 60} MIN LEFT`;
};
const countdown = until => {
  const s = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const when = iso => {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  const t = d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  if (d.toDateString() === now.toDateString()) return `Today, ${t}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday, ${t}`;
  return d.toLocaleDateString([], {month: 'short', day: 'numeric'});
};
const provider = p => p === 'google-drive' ? 'Google Drive' : 'Dropbox';
const pct = j => j.metrics?.total ? Math.min(100, (j.metrics.done || 0) / j.metrics.total * 100) : (j.status === 'Completed' ? 100 : 0);

function chipFor(j) {
  switch (j.status) {
    case 'Completed': return ['VERIFIED', 's-verified'];
    case 'Failed': return ['FAILED', 's-failed'];
    case 'Quota': return ['QUOTA', 's-paused'];
    case 'Paused': case 'Interrupted': return ['PAUSED', 's-paused'];
    case 'Cooling': return ['COOLING', 's-paused'];
    case 'Queued': return [j.running ? 'STARTING' : 'QUEUED', 's-paused'];
    case 'Waiting': return ['WAITING', 's-paused'];
    case 'Retrying': return ['RETRYING', 's-paused'];
    case 'Verifying': return ['VERIFYING', 's-downloading'];
    case 'Listing': return ['LISTING', 's-downloading'];
    case 'Checking': return ['CHECKING', 's-downloading'];
    default: return ['DOWNLOADING', 's-downloading'];
  }
}

function readout(j) {
  const p = Math.floor(pct(j));
  const coolUntil = j.cooldownUntil || 0;
  if (coolUntil > Date.now()) return `${p}% · GOOGLE IS RATE-LIMITING · RETRYING IN ${countdown(coolUntil)}`;
  switch (j.status) {
    case 'Completed': return `VERIFIED · SAVED TO ${(j.destination || '').toUpperCase()}`;
    case 'Paused': case 'Interrupted': return `${p}% · PAUSED · PROGRESS SAVED`;
    case 'Queued': return j.running ? `${p}% · STARTING` : `${p}% · WAITING IN QUEUE`;
    case 'Failed': return `${p}% · NEEDS ATTENTION · PROGRESS SAVED`;
    case 'Quota': return `${p}% · GOOGLE QUOTA · RETRY LATER`;
    case 'Listing': return 'LISTING FILES…';
    case 'Checking': return `${p}% · CHECKING LINK`;
    case 'Verifying': return `${p}% · VERIFYING`;
    case 'Waiting': return `${p}% · WAITING FOR NETWORK`;
    case 'Retrying': return `${p}% · RETRYING SOON`;
    default: {
      const m = j.metrics || {};
      const parts = [`${p}%`, speed(m.speed || 0)];
      const e = eta((m.total || 0) - (m.done || 0), m.speed || 0);
      if (e) parts.push(e);
      parts.push(`${m.connections || 0} CONN`);
      return parts.join(' · ');
    }
  }
}

function meta(j) {
  const parts = [j.kind === 'folder' ? 'Folder' : 'File'];
  if (j.kind === 'folder' && j.fileCount) parts.push(`${j.fileCount} files`);
  if (j.metrics?.total) parts.push(size(j.metrics.total));
  parts.push(provider(j.provider));
  return parts.join(' · ');
}

const isFinished = j => ['Completed'].includes(j.status);
const queueJobs = () => state.jobs.filter(j => !isFinished(j) || state.session.has(j.id));

// ---- toasts & dialogs ----------------------------------------------------
function toast(text, actions = [], ms = 6000) {
  const el = h('div', {class: 'toast card-in', role: 'status'}, h('span', {class: 't', text}),
    ...actions.map(a => h('button', {class: 'pill small pop', onclick: () => { a.run(); el.remove(); }, text: a.label})),
    h('button', {class: 'xbtn pop hit', 'aria-label': 'Dismiss', onclick: () => el.remove()}, svgX()));
  $('#toasts').append(el);
  if (ms) setTimeout(() => el.remove(), ms);
  return el;
}
const fail = error => toast(error?.message || String(error), [], 8000);
const run = fn => async (...args) => { try { return await fn(...args); } catch (e) { fail(e); } };

function dialog({title, text, buttons}) {
  return new Promise(resolve => {
    const close = value => { scrim.remove(); document.removeEventListener('keydown', esc); resolve(value); };
    const esc = e => { if (e.key === 'Escape') close(null); };
    const scrim = h('div', {class: 'scrim', onclick: e => { if (e.target === scrim) close(null); }},
      h('div', {class: 'dialog card-in', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dlgTitle'},
        h('h2', {id: 'dlgTitle', text: title}), h('p', {text}),
        h('div', {class: 'acts'}, ...buttons.map(b => h('button', {class: `pill pop ${b.class || ''}`, onclick: () => close(b.value), text: b.label})))));
    $('#modal').append(scrim);
    document.addEventListener('keydown', esc);
    scrim.querySelector('.dialog button:last-child')?.focus();
  });
}

async function confirmRemove(j) {
  const choice = await dialog({
    title: `Remove “${j.name}”?`,
    text: j.status === 'Completed'
      ? 'Remove from list keeps every downloaded file. Delete downloaded files moves only the files GOB downloaded for this item to the Recycle Bin / Trash.'
      : 'Remove from list keeps the saved progress on disk. Delete downloaded files moves this download’s partial and finished files to the Recycle Bin / Trash.',
    buttons: [{label: 'Cancel', value: null}, {label: 'Delete downloaded files', value: 'delete', class: 'danger'}, {label: 'Remove from list', value: 'remove', class: 'accent'}]
  });
  if (!choice) return;
  const card = document.querySelector(`[data-job="${j.id}"]`);
  if (card) { card.classList.add('card-out'); await new Promise(r => setTimeout(r, 300)); }
  await api.remove(j.id, choice === 'delete');
  state.session.delete(j.id);
  toast(choice === 'delete' ? 'Removed. GOB’s files went to the Recycle Bin / Trash.' : 'Removed from the list. Files were kept.');
}

// ---- downloads screen --------------------------------------------------
// Google Drive stays hidden until the Drive lab passes (experimentalDrive).
const driveOn = () => Boolean(state.info?.driveEnabled);
const sources = () => driveOn() ? 'Dropbox or Google Drive' : 'Dropbox';
const chipDefault = () => driveOn() ? 'DROPBOX · GOOGLE DRIVE' : 'DROPBOX';
const els = {};
function toggle(label, pressed, onclick, id) {
  return h('button', {class: 'toggle', 'aria-pressed': String(pressed), onclick, id}, h('span', {class: 'track'}, h('span', {class: 'knob'})), label);
}

function renderDownloads() {
  const detectChip = h('span', {class: 'chip', id: 'detectChip', text: chipDefault()});
  const input = h('input', {id: 'link', class: 'field', type: 'url', placeholder: driveOn() ? 'https://www.dropbox.com/scl/fo/…  or  https://drive.google.com/drive/folders/…' : 'https://www.dropbox.com/scl/fo/…', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'linkErr'});
  input.value = state.link;
  input.addEventListener('input', () => { state.link = input.value; state.err = ''; updateDetect(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') startDownload(); });
  const startBtn = h('button', {class: 'primary pop', id: 'startBtn', onclick: () => startDownload()}, 'Start download');
  const err = h('div', {class: 'err', id: 'linkErr', role: 'alert'});
  const saveLabel = h('b', {id: 'saveTo', title: state.settings.saveFolder || '', text: state.settings.saveFolder || 'Downloads'});
  const more = h('div', {class: 'more tab-in', id: 'morePanel', hidden: !state.more},
    h('label', {class: 'lbl'}, 'Custom filename', h('input', {class: 'field small', id: 'advName', placeholder: 'Keep the original name', maxlength: '180'})),
    h('label', {class: 'lbl'}, 'Connections (1–16, blank = automatic)', h('input', {class: 'field small', id: 'advConn', inputmode: 'numeric', placeholder: 'Automatic'})),
    h('label', {class: 'lbl'}, 'Speed cap in MB/s (blank = none)', h('input', {class: 'field small', id: 'advCap', inputmode: 'decimal', placeholder: 'No cap'})),
    h('label', {class: 'lbl'}, 'Expected SHA-256 (optional)', h('input', {class: 'field small', id: 'advSum', placeholder: '64 hex characters', spellcheck: 'false'})),
    h('div', {class: 'row wide'},
      toggle('Put in subfolder', state.adv.subfolder, e => { state.adv.subfolder = !state.adv.subfolder; e.currentTarget.setAttribute('aria-pressed', String(state.adv.subfolder)); }, 'advSub'),
      toggle('One pass (no resume)', state.adv.onePass, e => { state.adv.onePass = !state.adv.onePass; e.currentTarget.setAttribute('aria-pressed', String(state.adv.onePass)); }, 'advOne'))
  );
  for (const [id, key] of [['advName', 'name'], ['advConn', 'connections'], ['advCap', 'speedCap'], ['advSum', 'checksum']]) {
    const f = more.querySelector('#' + id);
    f.value = state.adv[key];
    f.addEventListener('input', () => { state.adv[key] = f.value; });
  }
  const queueList = h('div', {class: 'screen', id: 'queue', style: 'gap:18px'});
  els.queue = queueList;
  const banner = state.info.oldData ? h('div', {class: 'banner card-in', id: 'oldBanner'},
    h('span', {class: 't', text: 'Your GOB 1.x history stays in its old folder. GOB 2.0 starts a fresh list; nothing old was changed.'}),
    h('button', {class: 'pill small pop', onclick: run(() => api.openOldData()), text: 'Open old data folder'}),
    h('button', {class: 'pill small accent pop', onclick: run(async () => { await api.setSettings({oldDataNoteSeen: true}); state.info.oldData = false; $('#oldBanner')?.remove(); }), text: 'Got it'})) : null;
  const screen = h('div', {class: 'screen tab-in'},
    banner,
    h('section', {class: 'card', 'aria-labelledby': 'grabTitle'},
      h('div', {class: 'grab-head'}, h('h1', {class: 'title', id: 'grabTitle', text: 'Paste a link, grab the bytes.'}), detectChip),
      h('div', {class: 'grab-row'}, h('label', {for: 'link', class: 'sr', text: 'Share link'}), input, startBtn),
      err,
      h('div', {class: 'opts'},
        h('div', {class: 'saveto'}, h('span', {class: 'muted', text: 'Save to'}), saveLabel,
          h('button', {class: 'pill small pop', onclick: run(changeSaveFolder), text: 'Change'})),
        toggle('Brutal speed', state.brutal, e => { state.brutal = !state.brutal; e.currentTarget.setAttribute('aria-pressed', String(state.brutal)); }, 'brutal'),
        h('div', {class: 'seg', role: 'group', 'aria-label': 'Folder output'},
          h('button', {'aria-pressed': String(!state.zip), id: 'segFolder', onclick: () => setZip(false), text: 'Folder'}),
          h('button', {'aria-pressed': String(state.zip), id: 'segZip', onclick: () => setZip(true), text: 'One ZIP'})),
        h('button', {class: 'more-btn', 'aria-expanded': String(state.more), 'aria-controls': 'morePanel', onclick: e => {
          state.more = !state.more; more.hidden = !state.more; e.currentTarget.setAttribute('aria-expanded', String(state.more));
          e.currentTarget.textContent = state.more ? 'Less' : 'More';
        }, text: state.more ? 'Less' : 'More'})),
      more),
    h('div', {class: 'queue-head'},
      h('h2', {class: 'sub'}, 'Queue ', h('span', {class: 'count', id: 'queueCount'})),
      h('button', {class: 'pill yellow pop', id: 'pauseAll', onclick: run(pauseAllToggle)}, 'Pause all')),
    queueList);
  main.replaceChildren(screen);
  els.cards = new Map();
  updateDetect();
  renderQueue();
}

function setZip(zip) {
  state.zip = zip;
  $('#segFolder')?.setAttribute('aria-pressed', String(!zip));
  $('#segZip')?.setAttribute('aria-pressed', String(zip));
}

let detectSeq = 0;
async function updateDetect() {
  const chip = $('#detectChip'), err = $('#linkErr');
  if (!chip) return;
  const seq = ++detectSeq;
  const text = state.link.trim();
  const d = text ? await api.detect(text).catch(() => null) : null;
  if (seq !== detectSeq) return;
  state.detect = d;
  const label = d && !d.error ? d.label.toUpperCase() : chipDefault();
  if (chip.textContent !== label) {
    chip.textContent = label;
    chip.classList.remove('chip-bounce'); void chip.offsetWidth; chip.classList.add('chip-bounce');
  }
  chip.style.background = d && !d.error ? (d.provider === 'dropbox' ? 'var(--db)' : 'var(--gd)') : '';
  err.textContent = state.err || ((d?.comingSoon || text.length > 12) && d?.error ? d.error : '');
}

async function changeSaveFolder() {
  const folder = await api.chooseFolder(state.settings.saveFolder);
  if (!folder) return;
  state.settings = await api.setSettings({saveFolder: folder});
  const label = $('#saveTo');
  if (label) { label.textContent = folder; label.title = folder; }
}

async function startDownload(link = state.link) {
  const text = String(link || '').trim();
  const err = $('#linkErr');
  if (!text) { if (err) err.textContent = `Paste a ${sources()} link first.`; $('#link')?.focus(); return; }
  const d = await api.detect(text).catch(() => null);
  if (!d || d.error) { if (err) err.textContent = d?.error || `That doesn’t look like a ${sources()} link.`; return; }
  const btn = $('#startBtn');
  if (btn) btn.disabled = true;
  try {
    const conn = parseInt(state.adv.connections, 10);
    const cap = parseFloat(state.adv.speedCap);
    const id = await api.start({
      link: text, destination: state.settings.saveFolder, brutal: state.brutal, folderOutput: state.zip ? 'zip' : 'folder',
      name: state.adv.name.trim(), subfolder: state.adv.subfolder, onePass: state.adv.onePass, checksum: state.adv.checksum.trim(),
      connections: Number.isInteger(conn) && conn >= 1 && conn <= 16 ? conn : undefined,
      speedCap: Number.isFinite(cap) && cap > 0 ? Math.round(cap) : 0
    });
    state.session.add(id);
    state.link = ''; state.err = '';
    state.adv.name = ''; state.adv.checksum = '';
    const input = $('#link');
    if (input) input.value = '';
    for (const sel of ['#advName', '#advSum']) { const f = $(sel); if (f) f.value = ''; }
    updateDetect();
  } catch (e) {
    if (err) err.textContent = e.message;
  } finally { if (btn) btn.disabled = false; }
}

async function pauseAllToggle() {
  const anyRunning = state.jobs.some(j => j.running || j.status === 'Queued');
  if (anyRunning) await api.pauseAll(); else await api.resumeAll();
}

function buildCard(j) {
  const card = h('article', {class: 'job card-in', 'data-job': j.id, 'aria-label': j.name});
  const badge = h('div', {class: 'badge', 'aria-hidden': 'true'});
  const name = h('div', {class: 'n'}), metaEl = h('div', {class: 'm'});
  const chip = h('span', {class: 'status'});
  const actBtn = h('button', {class: 'pill pop'});
  const retryBtn = h('button', {class: 'pill pop', hidden: true, text: 'Retry failed'});
  const xBtn = h('button', {class: 'xbtn pop hit', 'aria-label': `Remove ${j.name}`}, svgX());
  const bar = h('div', {class: 'bar'});
  const read = h('span', {class: 'pix'});
  const showBtn = h('button', {class: 'linkbtn', hidden: true, 'aria-expanded': 'false'});
  const msg = h('div', {class: 'job-msg', 'aria-live': 'polite'});
  const kids = h('div', {class: 'kids tab-in', hidden: true});
  card.append(
    h('div', {class: 'job-top'}, badge, h('div', {class: 'job-name'}, name, metaEl), chip, actBtn, retryBtn, xBtn),
    h('div', {class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100'}, bar),
    h('div', {class: 'readout'}, read, showBtn), msg, kids);
  actBtn.addEventListener('click', run(async () => {
    const job = state.jobs.find(x => x.id === j.id);
    if (!job) return;
    if (job.status === 'Completed') await api.openFile(job.id);
    else if (job.running || job.status === 'Queued') await api.pause(job.id);
    else await api.resume(job.id);
  }));
  retryBtn.addEventListener('click', run(() => api.retry(j.id)));
  xBtn.addEventListener('click', run(() => confirmRemove(state.jobs.find(x => x.id === j.id) || j)));
  showBtn.addEventListener('click', run(async () => {
    if (state.open.has(j.id)) state.open.delete(j.id); else state.open.add(j.id);
    await refreshKids(j.id);
    updateCard(state.jobs.find(x => x.id === j.id) || j);
  }));
  return {card, badge, name, metaEl, chip, actBtn, retryBtn, bar, read, showBtn, msg, kids};
}

function updateCard(j) {
  const c = els.cards?.get(j.id);
  if (!c) return;
  c.badge.className = `badge ${j.provider === 'google-drive' ? 'gd' : 'db'}`;
  c.badge.textContent = j.provider === 'google-drive' ? 'GD' : 'DB';
  c.name.textContent = j.name; c.name.title = j.name;
  c.metaEl.textContent = meta(j);
  const [label, cls] = chipFor(j);
  c.chip.textContent = label; c.chip.className = `status ${cls}`;
  const active = j.running && !['Queued', 'Cooling', 'Waiting', 'Retrying'].includes(j.status);
  c.actBtn.textContent = j.status === 'Completed' ? (j.kind === 'folder' && j.folderOutput !== 'zip' ? 'Open folder' : 'Open') : (j.running || j.status === 'Queued') ? 'Pause' : 'Resume';
  c.retryBtn.hidden = !(j.kind === 'folder' && j.failedFiles > 0 && !j.running);
  const p = pct(j);
  c.bar.style.width = `${p}%`;
  c.bar.classList.toggle('zero', p < 0.5);
  c.bar.classList.toggle('stripes', active && j.status === 'Downloading');
  c.bar.parentElement.setAttribute('aria-valuenow', String(Math.floor(p)));
  c.read.textContent = readout(j);
  c.showBtn.hidden = j.kind !== 'folder' || !j.fileCount;
  const open = state.open.has(j.id);
  c.showBtn.textContent = open ? 'HIDE FILES' : 'SHOW FILES';
  c.showBtn.setAttribute('aria-expanded', String(open));
  const showMsg = ['Failed', 'Quota', 'Retrying', 'Waiting', 'Listing'].includes(j.status) || (j.status === 'Paused' && /Google/.test(j.message || '')) || (j.status === 'Completed' && /kept/.test(j.message || ''));
  c.msg.textContent = showMsg ? j.message || '' : '';
  c.msg.className = `job-msg ${j.status === 'Failed' ? 'bad' : ''}`;
  c.kids.hidden = !open;
  if (open) renderKids(c.kids, j);
}

async function refreshKids(id) {
  if (!state.open.has(id)) return;
  state.kids.set(id, await api.details(id).catch(() => []));
}

function renderKids(box, j) {
  const rows = j.children || state.kids.get(j.id) || [];
  const failed = rows.filter(r => ['Failed', 'Quota'].includes(r.status));
  const nodes = rows.map(r => {
    const p = r.size ? Math.min(100, (r.done || 0) / r.size * 100) : (r.status === 'Completed' ? 100 : 0);
    const label = r.status === 'Completed' ? 'DONE' : r.status === 'Failed' ? 'FAILED' : r.status === 'Quota' ? 'QUOTA' : r.status === 'Cooling' ? 'WAIT' : `${Math.floor(p)}%`;
    return h('div', {class: `kid ${['Failed', 'Quota'].includes(r.status) ? 'bad' : ''}`, title: r.message || r.name},
      h('span', {class: 'kn', text: r.name}), h('div', {class: 'kb'}, h('div', {class: 'bar', style: `width:${p}%`})), h('span', {class: 'kp', text: label}));
  });
  if (failed.length && !j.running) {
    nodes.push(h('div', {class: 'kids-actions'}, h('span', {class: 'muted', text: `${failed.length} file${failed.length === 1 ? '' : 's'} not finished: ${failed[0].message || ''}`}),
      h('button', {class: 'pill small pop', onclick: run(() => api.retry(j.id)), text: 'Retry'})));
  }
  if (!rows.length) nodes.push(h('span', {class: 'muted', text: 'The file list appears once listing finishes.'}));
  box.replaceChildren(...nodes);
}

function renderQueue() {
  if (state.tab !== 'downloads' || !els.queue) return;
  const jobs = queueJobs();
  $('#queueCount').textContent = `[${jobs.length}]`;
  const anyRunning = state.jobs.some(j => j.running || j.status === 'Queued');
  const pa = $('#pauseAll');
  pa.textContent = anyRunning ? 'Pause all' : 'Resume all';
  pa.disabled = !anyRunning && !state.jobs.some(j => ['Paused', 'Interrupted'].includes(j.status));
  const seen = new Set();
  for (const j of jobs) {
    seen.add(j.id);
    if (!els.cards.has(j.id)) {
      const c = buildCard(j);
      els.cards.set(j.id, c);
      els.queue.prepend(c.card);
    }
    updateCard(j);
  }
  for (const [id, c] of els.cards) {
    if (seen.has(id)) continue;
    els.cards.delete(id);
    if (c.card.classList.contains('card-out')) c.card.remove();
    else { c.card.classList.add('card-out'); setTimeout(() => c.card.remove(), 320); }
  }
  // Keep newest first.
  const order = jobs.map(j => els.cards.get(j.id).card);
  order.forEach((card, i) => { if (els.queue.children[i] !== card) els.queue.insertBefore(card, els.queue.children[i] || null); });
  let empty = $('#queueEmpty');
  if (!jobs.length && !empty) els.queue.append(h('div', {class: 'empty', id: 'queueEmpty'}, h('b', {text: 'Nothing in the queue'}), `Paste a ${sources()} link above, or drop one onto this window.`));
  if (jobs.length && empty) empty.remove();
}

// ---- history ------------------------------------------------------------
function renderHistory() {
  const search = h('input', {class: 'field small search', type: 'search', placeholder: 'Search history', 'aria-label': 'Search history'});
  search.value = state.search;
  const list = h('div', {class: 'list', id: 'histList'});
  search.addEventListener('input', () => { state.search = search.value; fillHistory(list); });
  main.replaceChildren(h('div', {class: 'screen tab-in'},
    h('div', {class: 'row', style: 'justify-content:space-between'}, h('h1', {class: 'title', text: 'History'}), search), list));
  fillHistory(list);
}

function fillHistory(list = $('#histList')) {
  if (!list) return;
  const q = state.search.trim().toLowerCase();
  const items = state.jobs.filter(j => ['Completed', 'Failed', 'Quota'].includes(j.status) && (!q || j.name.toLowerCase().includes(q)));
  if (!items.length) {
    list.replaceChildren(h('div', {class: 'hrow'}, h('span', {class: 'muted', text: q ? 'No finished downloads match that search.' : 'Finished and failed downloads show up here.'})));
    return;
  }
  list.replaceChildren(...items.map(j => {
    const [label, cls] = chipFor(j);
    const m = [j.kind === 'folder' ? `Folder${j.fileCount ? ` · ${j.fileCount} files` : ''}` : 'File', j.metrics?.total ? size(j.metrics.total) : '', when(j.finished || j.updated)].filter(Boolean).join(' · ');
    const btn = (text, fn, extra = {}) => h('button', {class: 'pill small pop', onclick: run(fn), text, ...extra});
    return h('div', {class: 'hrow'},
      h('span', {class: `badge small ${j.provider === 'google-drive' ? 'gd' : 'db'}`, 'aria-hidden': 'true', text: j.provider === 'google-drive' ? 'GD' : 'DB'}),
      h('div', {class: 'info'}, h('div', {class: 'n', text: j.name, title: j.name}), h('div', {class: 'm', text: j.status === 'Completed' ? m : `${m} · ${j.message || ''}`})),
      h('span', {class: `status ${cls}`, text: label === 'VERIFIED' ? 'DONE' : label}),
      h('div', {class: 'acts'},
        j.status === 'Completed' ? btn(j.kind === 'folder' && j.folderOutput !== 'zip' ? 'Open folder' : 'Open file', () => api.openFile(j.id)) : btn('Retry', () => api.resume(j.id)),
        btn('Show in folder', () => api.reveal(j.id)),
        btn('Open log', () => api.openLog(j.id)),
        btn('Download again', async () => { const id = await api.again(j.id); state.session.add(id); toast('Added to the queue again.'); }),
        h('button', {class: 'xbtn pop hit', 'aria-label': `Remove ${j.name}`, onclick: run(() => confirmRemove(j))}, svgX())));
  }));
}

// ---- settings -------------------------------------------------------------
const themes = {
  pink: {name: 'Retro Pink', bg: '#FF8AD8', shadow: '#5BBFBA', accent: '#D9B8FF'},
  coral: {name: '80s Coral', bg: '#FF5A4E', shadow: '#1E1A1D', accent: '#FFE9A8'},
  matte: {name: 'Night Matte', bg: '#2A2629', shadow: '#FF8AD8', accent: '#D9B8FF'}
};

async function setSetting(patch) {
  state.settings = await api.setSettings(patch);
  applyTheme();
}

function stepper(label, key, min, max, hint) {
  const val = h('span', {class: 'val', text: String(state.settings[key])});
  const change = d => run(async () => {
    const next = Math.min(max, Math.max(min, (state.settings[key] || min) + d));
    await setSetting({[key]: next});
    val.textContent = String(next);
  });
  return h('div', {class: 'setrow'}, h('div', {}, h('div', {text: label}), hint ? h('div', {class: 'hint', text: hint}) : null),
    h('div', {class: 'stepper'}, h('button', {class: 'round pop hit', 'aria-label': `Fewer: ${label}`, onclick: change(-1)}, '−'), val,
      h('button', {class: 'round pop hit', 'aria-label': `More: ${label}`, onclick: change(1)}, '+')));
}
function settingToggle(label, key, hint) {
  const btn = h('button', {class: 'toggle', role: 'switch', 'aria-checked': String(Boolean(state.settings[key])), 'aria-label': label, onclick: run(async () => {
    await setSetting({[key]: !state.settings[key]});
    btn.setAttribute('aria-checked', String(Boolean(state.settings[key])));
  })}, h('span', {class: 'track'}, h('span', {class: 'knob'})));
  return h('div', {class: 'setrow'}, h('div', {}, h('div', {text: label}), hint ? h('div', {class: 'hint', text: hint}) : null), btn);
}

function renderSettings() {
  const themeCards = Object.entries(themes).map(([key, t]) => h('button', {class: 'theme pop', 'aria-pressed': String(state.settings.theme === key), onclick: run(async () => {
    await setSetting({theme: key});
    document.querySelectorAll('.theme').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.key === key)));
  }), 'data-key': key},
  h('div', {class: 'swatch', style: `background:${t.bg}`}, h('span', {class: 'a', style: `background:${t.accent}`}), h('span', {class: 'b', style: `background:${t.shadow}`})),
  h('div', {class: 'tn'}, t.name, state.settings.theme === key ? h('span', {class: 'pix', style: 'font-family:var(--pixel);font-size:10px', text: 'ON'}) : null)));
  const folderLabel = h('b', {style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:360px', text: state.settings.saveFolder, title: state.settings.saveFolder});
  const upd = h('div', {class: 'setrow', id: 'updRow'});
  const partialRow = h('div', {class: 'setrow'});
  main.replaceChildren(h('div', {class: 'screen tab-in'},
    h('h1', {class: 'title', text: 'Settings'}),
    h('section', {class: 'set'}, h('h2', {text: 'Theme'}), h('div', {class: 'themes'}, ...themeCards)),
    h('section', {class: 'set'}, h('h2', {text: 'Transfers'}),
      stepper('Connections per file', 'connections', 1, 16, 'Normal mode. Brutal uses 16. GOB lowers this by itself if a server pushes back.'),
      stepper('Downloads at once', 'parallelJobs', 1, 4),
      stepper('Files in parallel (folders)', 'folderFiles', 1, 6, driveOn() ? 'Brutal adds one more. Google Drive folders always use 2.' : 'Brutal adds one more.'),
      settingToggle('Brutal speed by default', 'brutalDefault'),
      h('div', {class: 'setrow'}, h('div', {}, h('div', {text: 'Default save folder'}), folderLabel),
        h('button', {class: 'pill small pop', onclick: run(async () => { await changeSaveFolder(); folderLabel.textContent = state.settings.saveFolder; }), text: 'Change'}))),
    h('section', {class: 'set'}, h('h2', {text: 'Notifications & system'}),
      settingToggle('Notify me when a download finishes', 'notifyFinish'),
      settingToggle('Notify me when a download needs attention', 'notifyFail'),
      settingToggle(`Keep the ${state.info.platform === 'darwin' ? 'Mac' : 'PC'} awake while downloading`, 'keepAwake'),
      settingToggle('Launch GOB when I log in', 'launchAtStartup'),
      settingToggle('Reduce motion', 'reducedMotion', 'GOB also follows your system’s reduced-motion setting.')),
    h('section', {class: 'set'}, h('h2', {text: 'Updates'}), upd),
    renderAbout(),
    h('section', {class: 'set'}, h('h2', {text: 'Data'}),
      h('div', {class: 'setrow'}, h('div', {}, h('div', {text: 'Download history and logs'}), h('div', {class: 'hint', text: state.info.dataDir || ''})),
        h('button', {class: 'pill small pop', onclick: run(() => api.openData()), text: 'Open data folder'})),
      partialRow,
      state.info.oldDataExists ? h('div', {class: 'setrow'}, h('div', {text: 'GOB 1.x history (unchanged)'}), h('button', {class: 'pill small pop', onclick: run(() => api.openOldData()), text: 'Open old data folder'})) : null)));
  renderUpdateRow();
  renderPartialRow(partialRow);
}

// Settings > About. Clicking the version 7 times toggles the hidden
// "Experimental: Google Drive" switch (stored per machine).
let versionClicks = 0, versionTimer = null;
function renderAbout() {
  const forced = state.info.driveForcedByEnv;
  const version = h('button', {class: 'linkish', id: 'aboutVersion', style: 'all:unset;cursor:default', text: `GOB ${state.info.version || ''}`, onclick: run(async () => {
    clearTimeout(versionTimer); versionTimer = setTimeout(() => { versionClicks = 0; }, 3000);
    if (++versionClicks < 7) return;
    versionClicks = 0;
    if (forced) { toast('Google Drive is switched on by GOB_EXPERIMENTAL_DRIVE=1.'); return; }
    state.settings = await api.setSettings({experimentalDrive: !state.settings.experimentalDrive});
    state.info = {...state.info, ...(await api.info())};
    toast(`Experimental: Google Drive ${state.info.driveEnabled ? 'on' : 'off'} on this ${state.info.platform === 'darwin' ? 'Mac' : 'PC'}.`);
    renderTab();
  })});
  return h('section', {class: 'set'}, h('h2', {text: 'About'}),
    h('div', {class: 'setrow'}, h('div', {}, version, h('div', {class: 'hint', text: 'Grab Our Bytes. Fast, resumable Dropbox downloads.'}))),
    driveOn() ? h('div', {class: 'setrow'}, h('div', {}, h('div', {text: 'Experimental: Google Drive'}), h('div', {class: 'hint', text: forced ? 'On (GOB_EXPERIMENTAL_DRIVE=1).' : 'On for this computer. Click the version 7 times to switch it off.'}))) : null,
    driveOn() ? googleRow() : null);
}

// Drive lab: "Use my Google login" so busy Drive files download as you.
function googleRow() {
  const row = h('div', {class: 'setrow', id: 'googleRow'});
  const paint = s => row.replaceChildren(
    h('div', {}, h('div', {text: 'Google account'}), h('div', {class: 'hint', text: s?.signedIn
      ? `Signed in${s.source === 'cookies.txt' ? ' (from cookies.txt)' : ''}. Busy Drive files download as you. Stored encrypted on this computer only.`
      : 'Optional. Sign in so files Google calls “too busy” can still download.'})),
    h('div', {class: 'row'}, ...(s?.signedIn
      ? [h('button', {class: 'pill small pop', onclick: run(async () => { paint(await api.googleSignOut()); toast('Signed out of Google. GOB deleted the saved sign-in.'); }), text: 'Sign out'})]
      : [h('button', {class: 'pill small accent pop', onclick: run(async () => { const r = await api.googleSignIn(); paint(r); if (r.signedIn) toast('Signed in to Google.'); }), text: 'Sign in'}),
         h('button', {class: 'pill small pop', onclick: run(async () => { const r = await api.googleImport(); paint(r); if (r.signedIn) toast('Google sign-in imported.'); }), text: 'Import cookies.txt'})])));
  paint(null);
  api.googleStatus().then(paint).catch(() => {});
  return row;
}

async function renderPartialRow(row) {
  const count = await api.countPartials().catch(() => 0);
  row.replaceChildren(h('div', {}, h('div', {text: 'Clear leftover partial files'}), h('div', {class: 'hint', text: count ? `${count} leftover file${count === 1 ? '' : 's'} from finished or removed downloads.` : 'No leftovers found. Downloads you can still resume are never touched.'})),
    h('button', {class: 'pill small pop', disabled: !count, onclick: run(async () => {
      const ok = await dialog({title: 'Clear leftover partial files?', text: `${count} leftover file${count === 1 ? '' : 's'} from finished or removed downloads will move to the Recycle Bin / Trash. Downloads you can still resume are not touched.`, buttons: [{label: 'Cancel', value: false}, {label: 'Move to Recycle Bin', value: true, class: 'danger'}]});
      if (!ok) return;
      const n = await api.clearPartials();
      toast(`${n} leftover file${n === 1 ? '' : 's'} moved to the Recycle Bin / Trash.`);
      renderPartialRow(row);
    }), text: 'Clear'}));
}

function renderUpdateRow() {
  const row = $('#updRow');
  if (!row) return;
  const u = state.update || {};
  const busy = state.jobs.some(j => j.running);
  const buttons = [h('button', {class: 'pill small pop', disabled: u.checking, onclick: run(async () => { state.update = await api.checkUpdate(); renderUpdateRow(); }), text: 'Check for updates'})];
  if (u.available) buttons.push(h('button', {class: 'pill small accent pop', disabled: busy, title: busy ? 'Pause or finish downloads first' : '', onclick: run(() => api.installUpdate()), text: `Update GOB to ${u.version}`}));
  row.replaceChildren(h('div', {}, h('div', {text: `GOB ${state.info.version || ''}`}),
    h('div', {class: 'hint', text: u.progress && u.progress < 1 ? `Downloading update… ${Math.floor(u.progress * 100)}%` : (u.message || 'GOB checks for updates when it opens and every hour.') + (u.available && busy ? ' Pause or finish downloads to update.' : '')})),
  h('div', {class: 'row'}, ...buttons));
}

// ---- chrome -----------------------------------------------------------------
function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme || 'pink';
  document.documentElement.classList.toggle('reduce-motion', Boolean(state.settings.reducedMotion));
}

function renderTab() {
  document.querySelectorAll('.navbtn').forEach(b => b.toggleAttribute('aria-current', false));
  document.querySelector(`.navbtn[data-tab="${state.tab}"]`)?.setAttribute('aria-current', 'page');
  els.queue = null;
  if (state.tab === 'downloads') renderDownloads();
  else if (state.tab === 'history') renderHistory();
  else renderSettings();
  main.scrollTop = 0;
}

function renderSpeed() {
  const running = state.jobs.filter(j => j.running);
  const total = running.reduce((s, j) => s + (j.metrics?.speed || 0), 0);
  const conns = running.reduce((s, j) => s + (j.metrics?.connections || 0), 0);
  $('#totalSpeed').textContent = speed(total);
  $('#activeText').textContent = `${running.length} ACTIVE · ${conns} CONN`;
  const q = queueJobs().filter(j => j.status !== 'Completed').length;
  $('#navQueue').textContent = q ? `[${q}]` : '';
}

function onJobs(jobs) {
  for (const j of jobs) if (j.running) state.session.add(j.id);
  state.jobs = jobs;
  renderSpeed();
  if (state.tab === 'downloads') renderQueue();
  else if (state.tab === 'history') fillHistory();
  else renderUpdateRow();
}

// Live countdown + open folder file lists refresh.
const kidsSettled = new Set();
setInterval(async () => {
  if (state.tab !== 'downloads' || !els.cards) return;
  for (const j of state.jobs) {
    if (j.cooldownUntil > Date.now()) updateCard(j);
    if (!state.open.has(j.id) || j.children) continue;
    // Refresh while running, and once more after it stops, so a list opened
    // during listing fills in when the folder finishes.
    if (j.running) { kidsSettled.delete(j.id); await refreshKids(j.id); updateCard(j); }
    else if (!kidsSettled.has(j.id)) { kidsSettled.add(j.id); await refreshKids(j.id); updateCard(j); }
  }
}, 1000);

async function maybeOfferClipboard() {
  const link = await api.clipboardLink().catch(() => '');
  if (!link || link === state.offeredClip || link === state.link || state.jobs.some(j => j.link === link)) return;
  state.offeredClip = link;
  const d = await api.detect(link).catch(() => null);
  toast(`Found a ${d?.label || 'share'} link on your clipboard.`, [{label: 'Add it', run: () => {
    state.tab = 'downloads'; renderTab();
    state.link = link; const input = $('#link'); if (input) input.value = link; updateDetect(); startDownload(link);
  }}], 9000);
}

function setupChrome() {
  document.querySelectorAll('.navbtn').forEach(b => b.addEventListener('click', () => { state.tab = b.dataset.tab; renderTab(); }));
  $('#winMin').addEventListener('click', () => {
    document.body.classList.add('minimizing');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || state.settings.reducedMotion;
    setTimeout(() => { api.minimize(); document.body.classList.remove('minimizing'); }, reduce ? 0 : 160);
  });
  $('#winMax').addEventListener('click', run(async () => setMax(await api.maximize())));
  $('#winClose').addEventListener('click', () => api.close());
  $('#titlebar').addEventListener('dblclick', e => { if (!e.target.closest('button')) api.maximize().then(setMax); });
  // Drag and drop a link or .url shortcut anywhere on the window.
  let depth = 0;
  window.addEventListener('dragenter', e => { e.preventDefault(); depth++; document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; document.body.classList.remove('dragging'); } });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', run(async e => {
    e.preventDefault(); depth = 0; document.body.classList.remove('dragging');
    let link = '';
    const file = [...(e.dataTransfer.files || [])][0];
    if (file && /\.url$/i.test(file.name)) link = await api.urlFromShortcut(file);
    else link = (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '').split(/\r?\n/).find(l => l && !l.startsWith('#')) || '';
    if (!link) { toast(`Drop a ${sources()} link, or a .url shortcut.`); return; }
    state.tab = 'downloads'; renderTab();
    state.link = link.trim(); const input = $('#link'); if (input) input.value = state.link; await updateDetect();
    await startDownload(state.link);
  }));
}
function setMax(maximized) {
  document.body.classList.toggle('maximized', Boolean(maximized));
  $('#winMax').setAttribute('aria-label', maximized ? 'Restore' : 'Maximize');
}

async function init() {
  setupChrome();
  [state.info, state.settings, state.jobs, state.update] = await Promise.all([api.info(), api.settings(), api.jobs(), api.updateState()]);
  state.info.oldDataExists = state.info.oldData;
  state.brutal = Boolean(state.settings.brutalDefault);
  $('#brandSub').textContent = `GRAB OUR BYTES · ${state.info.version || '2.0'}`;
  for (const j of state.jobs) if (j.running || j.status !== 'Completed') state.session.add(j.id);
  applyTheme();
  renderTab();
  renderSpeed();
  $('#netNote').hidden = state.info.online !== false;
  api.on(event => {
    if (event.type === 'jobs') onJobs(event.jobs);
    else if (event.type === 'update') { const was = state.update?.available; state.update = event.update; renderUpdateRow(); if (!was && event.update.available) toast(`GOB ${event.update.version} is ready to install.`, [{label: 'Settings', run: () => { state.tab = 'settings'; renderTab(); }}]); }
    else if (event.type === 'network') $('#netNote').hidden = event.online;
    else if (event.type === 'window') {
      if ('maximized' in event) setMax(event.maximized);
      if (event.restored) { document.body.classList.add('restoring'); setTimeout(() => document.body.classList.remove('restoring'), 320); }
      if (event.focused) maybeOfferClipboard();
    }
  });
  if (!state.info.aria) toast('The download engine (aria2) is missing from this install. Reinstall GOB.', [], 0);
  maybeOfferClipboard();
}
init().catch(fail);
