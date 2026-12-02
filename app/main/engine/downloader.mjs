// GOB 2.0 transfer engine. Ported from the 1.2.4 Mac engine
// (mac/Sources/engine.mjs) with the 2.0 fixes: several jobs at once,
// adaptive connections instead of "drop to 1", unlimited retries for
// transient errors, relaxed source identity, parallel folder files with a
// shared connection budget, and no-sign-in Google Drive with cooldowns.
import {randomUUID} from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {transfer, transferOptions} from './aria2.mjs';
import {allowedDropboxRedirect, dropboxFolderTitle, isDropboxLink, listDropboxFolder, parseDropboxLink} from './dropbox.mjs';
import {
  allowedDriveRedirect, classifyDrivePage, createDriveClient, createPageClient, discoverGoogleDriveFolder,
  driveApiMediaRequest, driveUsercontentRequest, isGoogleDriveLink, parseGoogleDriveLink, API as DRIVE_API, USERCONTENT
} from './gdrive.mjs';
import {compareSource, plainRequestCheck, probe as defaultProbe} from './probe.mjs';
import {mergeCookieHeaders} from './gcookies.mjs';
import {Adaptive, backoffSeconds, folderAllocation, folderParallel, formatCountdown, LIMITS, ProviderGate} from './scheduler.mjs';
import {JobStore, UUID} from './store.mjs';
import {assertRealDirectory, checkHeader, checkSaveLocation, digestFile, publish as defaultPublish, verifyPrefix} from './verify.mjs';
import {verifyZip, writeZip} from './zip.mjs';
import {DownloadError, fileInfo, iso, samePath, sha256} from './util.mjs';

const ACTIVE = new Set(['Listing', 'Checking', 'Downloading', 'Retrying', 'Verifying', 'Cooling', 'Waiting']);
const provName = p => p === 'google-drive' ? 'Google Drive' : 'Dropbox';
const abortReason = signal => signal?.reason?.gob || 'pause';

export function detectLink(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  try {
    if (isGoogleDriveLink(text)) {
      const p = parseGoogleDriveLink(text);
      return {provider: 'google-drive', folder: p.folder, label: p.folder ? 'Drive folder' : 'Drive file'};
    }
    if (isDropboxLink(text)) {
      const p = parseDropboxLink(text);
      return {provider: 'dropbox', folder: p.folder, label: p.folder ? 'Dropbox folder' : 'Dropbox file'};
    }
  } catch (error) { return {error: error.message}; }
  return {error: 'That doesn’t look like a Dropbox or Google Drive link.'};
}

function cleanName(name) {
  const value = String(name || '').trim().normalize('NFC').replace(/[<>:"|?*\\/\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
  if (!value || value.startsWith('.') || Buffer.byteLength(value) > 180 ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) {
    throw new DownloadError('Choose a regular filename of 180 bytes or fewer.');
  }
  return value;
}

// GOB 1.x source key (legacy/windows/Dropbox-Downloader.ps1): SHA-256 of the
// share link without dl/raw/st, or of "google-drive:<id>:<resourceKey>".
export function legacySourceKey(job) {
  if (job.provider === 'google-drive') return sha256(`google-drive:${job.driveFile?.id || ''}:${job.driveFile?.resourceKey || ''}`);
  const u = new URL(job.link);
  if (/(^|\.)dl\.dropboxusercontent\.com$/.test(u.hostname)) { u.hash = ''; return sha256(u.href); }
  const query = u.search.replace(/^\?/, '').split('&').filter(part => part && !/^(dl|raw|st)(=|$)/.test(part));
  return sha256(`${u.origin}${u.pathname}?${query.join('&')}`);
}

export async function findLegacyPartial(job, sample) {
  const prefix = `${job.name}.`;
  const pattern = {test: n => n.startsWith(prefix) && /^[0-9a-f]{16}\.part\.resume\.json$/.test(n.slice(prefix.length))};
  let names = [];
  try { names = await fs.readdir(job.destination); } catch { return null; }
  const key = legacySourceKey(job);
  const found = [];
  for (const name of names.filter(n => pattern.test(n.normalize('NFC')))) {
    const marker = path.join(job.destination, name);
    let state;
    try { const text = await fs.readFile(marker, 'utf8'); state = JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text); } catch { continue; }
    const partial = marker.slice(0, -'.resume.json'.length);
    if (state?.SourceKey === key && Number(state.Size) === sample.total && String(state.Prefix).toLowerCase() === sample.prefix &&
        (await fileInfo(partial))?.isFile() && (await fileInfo(`${partial}.aria2`))?.isFile()) found.push(partial);
  }
  if (found.length > 1) throw new DownloadError('Several unfinished GOB 1.x downloads match this file. Choose a different filename to start fresh; the old files were kept.');
  return found[0] || null;
}

export class Engine {
  constructor({dataDir, aria, emit = () => {}, trash, settings = () => ({}), request = fetch, sleep = delay,
    driveApiKey = '', providers = {}, publish = defaultPublish, probe = defaultProbe, version = 'GOB 2.0.0', driveCookies = () => '', labDeleteVerified = false,
    online = () => true, gate = new ProviderGate(), now = Date.now, canRun = () => true}) {
    Object.assign(this, {dataDir, aria, emit, trash, settings, request, sleep, driveApiKey, publish, probe, version, online, gate, now, canRun, driveCookies, labDeleteVerified});
    this.providers = {
      dropbox: {parse: parseDropboxLink, allow: allowedDropboxRedirect, list: listDropboxFolder, ...providers.dropbox},
      drive: {apiBase: DRIVE_API, usercontent: USERCONTENT, allow: allowedDriveRedirect, folderPage: undefined, ...providers.drive}
    };
    this.store = new JobStore(path.join(dataDir, 'jobs'));
    this.jobs = new Map();
    this.running = new Map();      // id -> {controller, task}
    this.held = new Set();         // ids paused by sleep / network loss
    this.views = new Map();        // id -> live children/metrics not persisted every tick
    this.emitTimer = null;
  }

  conf() {
    const s = this.settings() || {};
    return {
      parallelJobs: Math.min(4, Math.max(1, Number(s.parallelJobs) || 2)),
      connections: Math.min(16, Math.max(1, Number(s.connections) || LIMITS.normalConnections)),
      folderFiles: Math.min(6, Math.max(1, Number(s.folderFiles) || LIMITS.folderFiles.normal)),
      notifyFinish: s.notifyFinish !== false, notifyFail: s.notifyFail !== false,
      allocation: s.allocation || 'none'
    };
  }

  // ---- persistence & views ---------------------------------------------
  async load() {
    await this.store.init();
    for (const job of await this.store.loadAll()) {
      if (ACTIVE.has(job.status) || job.status === 'Interrupted') {
        // GOB was closed or crashed mid-transfer: continue automatically.
        job.status = 'Queued';
        job.message = 'Continuing after GOB was closed. Saved progress is checked first.';
        await this.store.save(job);
        await this.log(job, job.message);
      }
      this.jobs.set(job.id, job);
    }
    this.changed(true);
  }

  log(job, message) { return this.store.log(job.rootId || job.id, message); }
  save(job) { job.updated = iso(); return this.store.save(job); }

  view(job) {
    const live = this.views.get(job.id) || {};
    const {link, source, ready, entries, directories, partial, driveFile, driveRoot, ...rest} = job;
    return {
      ...rest, ...live,
      canResume: ['Paused', 'Failed', 'Interrupted', 'Quota', 'Queued'].includes(job.status),
      running: this.running.has(job.id)
    };
  }
  snapshot() {
    return [...this.jobs.values()].sort((a, b) => b.created.localeCompare(a.created)).map(job => this.view(job));
  }
  changed(now = false) {
    if (now) { clearTimeout(this.emitTimer); this.emitTimer = null; this.emit({type: 'jobs', jobs: this.snapshot()}); return; }
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => { this.emitTimer = null; this.emit({type: 'jobs', jobs: this.snapshot()}); }, 250);
  }
  async status(job, status, message, extra = {}) {
    Object.assign(job, {status, message}, extra);
    await this.save(job);
    this.changed(true);
  }
  notify(kind, title, body) {
    const c = this.conf();
    if ((kind === 'finish' && c.notifyFinish) || (kind === 'fail' && c.notifyFail)) this.emit({type: 'notify', title, body});
  }

  // ---- starting jobs -----------------------------------------------------
  driveClient() {
    if (this.driveApiKey) {
      this.driveApi ||= createDriveClient({apiKey: this.driveApiKey, apiBase: this.providers.drive.apiBase, request: this.request, sleep: this.sleep});
      return this.driveApi;
    }
    this.drivePages ||= createPageClient({request: this.request, ...(this.providers.drive.folderPage ? {folderBase: this.providers.drive.folderPage} : {})});
    return this.drivePages;
  }

  async start(input) {
    const link = String(input.link || '').trim();
    const drive = isGoogleDriveLink(link);
    let parsed, name, folder, driveFile;
    if (drive) {
      parsed = parseGoogleDriveLink(link);
      folder = parsed.folder;
      if (this.driveApiKey) {
        const meta = await this.driveClient().metadata(parsed.id, parsed.resourceKey);
        const isFolder = meta.mimeType === 'application/vnd.google-apps.folder';
        if (parsed.folder !== isFolder) throw new DownloadError(parsed.folder ? 'This Google Drive link does not point to a folder.' : 'This Google Drive link points to a folder.');
        if (!isFolder && meta.mimeType.startsWith('application/vnd.google-apps.')) throw new DownloadError('This is a Google Docs, Sheets or Slides file. GOB downloads regular files only.');
        if (!isFolder && meta.capabilities?.canDownload === false) throw new DownloadError('The owner has disabled downloading for this Google Drive item.');
        name = meta.name;
        if (!isFolder) driveFile = {id: meta.id, name: meta.name, mimeType: meta.mimeType, size: Number(meta.size), md5Checksum: meta.md5Checksum || '', resourceKey: meta.resourceKey || parsed.resourceKey || ''};
      } else if (!folder) {
        const sample = await this.probeDrive({id: parsed.id, mimeType: 'application/octet-stream', resourceKey: parsed.resourceKey}, {});
        name = sample.filename || 'Google Drive file';
        driveFile = {id: parsed.id, name, mimeType: 'application/octet-stream', size: sample.total, md5Checksum: '', resourceKey: parsed.resourceKey};
      } else name = (await this.driveClient().metadata(parsed.id, parsed.resourceKey)).name || 'Google Drive folder';
    } else {
      parsed = this.providers.dropbox.parse(link);
      folder = parsed.folder;
      name = parsed.name;
      if (folder && !String(input.name || '').trim() && /^https:\/\/(www\.)?dropbox\.com\//.test(parsed.original)) {
        name = (await dropboxFolderTitle(parsed.original, {request: this.request})) || name;
      }
    }
    let chosen = String(input.name || '').trim() || name;
    const ext = path.extname(name || '');
    if (!folder && !path.extname(chosen) && ext) chosen += ext;
    const outputName = cleanName(folder && input.folderOutput === 'zip' && !/\.zip$/i.test(chosen) ? `${chosen}.zip` : chosen);
    if (typeof input.destination !== 'string' || !path.isAbsolute(input.destination)) throw new DownloadError('Choose a save folder.');
    let destination = await fs.realpath(input.destination).catch(() => { throw new DownloadError('The save folder is unavailable. Choose another folder.'); });
    const checksum = String(input.checksum || '').trim().toLowerCase();
    if (folder && checksum) throw new DownloadError('Expected SHA-256 applies to a single file. Leave it blank for a folder.');
    if (checksum && !/^[a-f0-9]{64}$/.test(checksum)) throw new DownloadError('Enter a 64-character SHA-256.');
    if (input.subfolder) {
      destination = path.join(destination, path.parse(outputName).name);
      if (folder && input.folderOutput === 'zip' && await fileInfo(destination)) throw new DownloadError('The subfolder already exists. Choose a new name or turn off "Put in subfolder".');
      await fs.mkdir(destination, {recursive: true});
      destination = await fs.realpath(destination);
    }
    if (!(await fileInfo(destination))?.isDirectory()) throw new DownloadError('Choose an available save folder.');
    const folderOutput = folder && input.folderOutput === 'zip' ? 'zip' : 'folder';
    const target = path.join(destination, outputName);
    const folderRoot = folder && folderOutput === 'zip' ? path.join(destination, `${path.parse(outputName).name} (GOB files)`) : target;
    if (await fileInfo(target) || (folderRoot !== target && await fileInfo(folderRoot))) {
      throw new DownloadError('Something with that name already exists in the save folder. Choose a different name.');
    }
    if ([...this.jobs.values()].some(j => j.status !== 'Completed' && samePath(j.target, target))) {
      throw new DownloadError('This destination already has a download in the list. Use Resume on it.');
    }
    const job = {
      id: randomUUID(), created: iso(), updated: iso(), provider: drive ? 'google-drive' : 'dropbox',
      kind: folder ? 'folder' : 'file', link: parsed.original, name: outputName, destination, target, folderRoot, folderOutput,
      brutal: Boolean(input.brutal), onePass: !folder && Boolean(input.onePass), checksum,
      connections: input.connections ? Math.min(16, Math.max(1, Math.floor(Number(input.connections)))) : null,
      speedCap: Math.min(9999, Math.max(0, Math.floor(Number(input.speedCap) || 0))),
      driveFile, driveRoot: drive && folder ? {id: parsed.id, resourceKey: parsed.resourceKey} : undefined,
      status: 'Queued', message: 'Waiting to start.',
      metrics: {done: 0, total: driveFile?.size || 0, speed: 0, connections: 0}
    };
    await this.store.create(job);
    this.jobs.set(job.id, job);
    await this.log(job, `Added ${provName(job.provider)} ${job.kind} (${this.version}).`);
    this.changed(true);
    this.pump();
    return job.id;
  }

  // ---- queue -------------------------------------------------------------
  pump() {
    if (this.stopping) return;
    const {parallelJobs} = this.conf();
    const queued = [...this.jobs.values()].filter(j => j.status === 'Queued' && !this.running.has(j.id) && !this.held.has(j.id) && this.canRun(j))
      .sort((a, b) => a.created.localeCompare(b.created));
    for (const job of queued) {
      if (this.running.size >= parallelJobs) break;
      this.launch(job);
    }
  }

  launch(job) {
    const controller = new AbortController();
    const entry = {controller};
    this.running.set(job.id, entry);
    entry.task = (async () => {
      try {
        if (job.kind === 'folder') await this.runFolder(job, controller.signal);
        else await this.runFile(job, controller.signal, this.fileContext(job));
      } catch (error) {
        job.status = 'Failed';
        job.message = error?.message || 'GOB could not finish this download. Saved files were kept.';
        await this.save(job).catch(() => {});
      } finally {
        this.running.delete(job.id);
        this.views.delete(job.id);
        this.changed(true);
        this.pump();
      }
    })();
    this.changed(true);
  }

  fileContext(job) {
    const c = this.conf();
    const drive = job.provider === 'google-drive';
    const target = job.connections || (drive ? (job.brutal ? 4 : LIMITS.drive.connections) : job.brutal ? LIMITS.brutalConnections : c.connections);
    return {connections: target, report: () => this.changed(), log: m => this.log(job, m), save: () => this.save(job), topLevel: true};
  }

  async abortJob(id, reason) {
    const entry = this.running.get(id);
    if (!entry) return;
    entry.controller.abort({gob: reason});
    await entry.task;
  }

  async pause(id) {
    const job = this.jobs.get(id);
    if (!job) throw new DownloadError('That download is no longer in the list.');
    this.held.delete(id);
    if (this.running.has(id)) { await this.abortJob(id, 'pause'); return; }
    if (['Queued', 'Interrupted'].includes(job.status)) await this.status(job, 'Paused', 'Paused. Use Resume to continue.');
  }

  async resume(id) {
    const job = this.jobs.get(id);
    if (!job) throw new DownloadError('That download is no longer in the list.');
    if (this.running.has(id) || job.status === 'Completed') return;
    if (job.pausedByGoogle) { this.gate.reset(); job.pausedByGoogle = false; }
    if (job.kind === 'folder' && job.listed) {
      // Resume also retries files that failed or hit a quota last time.
      const children = new JobStore(this.store.file(job.id, 'children'));
      for (const child of await children.loadAll()) {
        if (['Failed', 'Quota'].includes(child.status) || child.pausedByGoogle) {
          Object.assign(child, {status: 'Queued', message: 'Retrying.', pausedByGoogle: false});
          await children.save(child);
        }
      }
    }
    await this.status(job, 'Queued', 'Waiting to start.');
    this.pump();
  }

  async pauseAll() { await Promise.all([...this.jobs.values()].filter(j => this.running.has(j.id) || j.status === 'Queued').map(j => this.pause(j.id))); }
  async resumeAll() { for (const job of this.jobs.values()) if (['Paused', 'Interrupted'].includes(job.status)) await this.resume(job.id); }

  async retryFailed(id) { await this.resume(id); }

  // Per-file rows for a folder card ("SHOW FILES"), also when not running.
  async details(id) {
    const job = this.jobs.get(id);
    if (!job || job.kind !== 'folder') return [];
    if (this.views.get(id)?.children) return this.views.get(id).children;
    if (!job.listed) return [];
    const kids = new Map((await new JobStore(this.store.file(job.id, 'children')).loadAll()).map(c => [c.id, c]));
    return job.entries.slice(0, 500).map(e => {
      const c = kids.get(e.id) || {};
      const size = c.expectedSize ?? c.source?.total ?? e.size ?? 0;
      return {id: e.id, name: e.remote || e.local, size, status: c.status || 'Queued', message: c.message || '', done: c.status === 'Completed' ? size : c.metrics?.done || 0};
    });
  }

  // Sleep / network loss: stop transfers cleanly and continue later.
  async hold(reason) {
    const ids = [...this.running.keys()];
    for (const id of ids) this.held.add(id);
    await Promise.all(ids.map(id => this.abortJob(id, 'hold')));
    for (const id of ids) {
      const job = this.jobs.get(id);
      if (job) await this.status(job, 'Queued', reason === 'offline' ? 'Waiting for the network to come back…' : 'Waiting for the computer to wake up…');
    }
  }
  release() {
    this.held.clear();
    this.pump();
  }

  async shutdown() {
    this.stopping = true;
    await Promise.all([...this.running.keys()].map(id => this.abortJob(id, 'shutdown')));
  }

  activeCount() { return this.running.size; }

  async remove(id, {deleteFiles = false} = {}) {
    const job = this.jobs.get(id);
    if (!job) return;
    if (this.running.has(id)) await this.abortJob(id, 'remove');
    if (deleteFiles) {
      if (typeof this.trash !== 'function') throw new DownloadError('The Recycle Bin is unavailable. No files were removed.');
      for (const file of await this.trackedFiles(job)) {
        await this.trash(file).catch(() => {});
        await this.log(job, 'Moved a GOB download file to the Recycle Bin/Trash.');
      }
    }
    await this.log(job, deleteFiles ? 'Removed from the list after moving its files to the Recycle Bin/Trash.' : 'Removed from the list. Downloaded files were kept.');
    this.jobs.delete(id);
    await this.store.archive(id);
    this.changed(true);
    this.pump();
  }

  partialPaths(job) {
    if (!job.partial) return [];
    return [job.partial, `${job.partial}.aria2`, ...(job.legacyResume ? [job.legacyResume] : [])];
  }

  matchesFinished(ready, info) {
    return Boolean(ready?.verified && info?.isFile() && info.size === ready.size && info.mtimeMs === ready.modified);
  }

  // Only files GOB itself created and can still prove are its own.
  async trackedFiles(job) {
    const files = [];
    const add = async (file, check) => { const info = await fileInfo(file); if (info?.isFile() && (!check || check(info))) files.push(file); };
    const one = async rec => {
      for (const p of this.partialPaths(rec)) await add(p);
      if (rec.status === 'Completed') await add(rec.target, info => this.matchesFinished(rec.ready, info));
    };
    if (job.kind === 'folder') {
      for (const child of await new JobStore(this.store.file(job.id, 'children')).loadAll()) await one(child);
      if (job.folderOutput === 'zip') await add(job.target, info => this.matchesFinished(job.archiveReady, info));
    } else await one(job);
    return files;
  }

  // Leftover partials: from finished or removed jobs only (never from a job
  // that can still resume).
  async leftoverPartials() {
    const candidates = [];
    const consider = rec => { if (rec?.partial) candidates.push(...this.partialPaths(rec)); };
    for (const job of this.jobs.values()) {
      if (this.running.has(job.id) || job.status !== 'Completed') continue;
      if (job.kind === 'folder') for (const c of await new JobStore(this.store.file(job.id, 'children')).loadAll()) consider(c);
      else consider(job);
    }
    const removed = new JobStore(path.join(this.dataDir, 'removed'));
    for (const job of await removed.loadAll()) {
      if (job.kind === 'folder') for (const c of await new JobStore(path.join(this.dataDir, 'removed', job.id, 'children')).loadAll()) consider(c);
      else consider(job);
    }
    const existing = [];
    for (const file of candidates) if ((await fileInfo(file))?.isFile()) existing.push(file);
    return existing;
  }

  // ---- Google Drive source resolution ------------------------------------
  async probeDrive(file, {signal, route = 'usercontent'}) {
    const request = route === 'api'
      ? driveApiMediaRequest(file, {apiKey: this.driveApiKey, apiBase: this.providers.drive.apiBase})
      : driveUsercontentRequest(file, {base: this.providers.drive.usercontent});
    if (!request) throw new DownloadError('Google Drive returned a page GOB does not recognise instead of the file.', {kind: 'unusable'});
    const sample = await this.probe(request.url, {
      signal, request: this.request, allow: this.providers.drive.allow, headers: request.headers, provider: 'Google Drive',
      // Drive lab: the user's own Google cookies (empty when signed out).
      // Never logged; only passed as request headers.
      cookiesFor: request.route === 'usercontent' ? url => this.driveCookies(url) : undefined,
      onHtml: (text, info) => classifyDrivePage(text, info.url)
    });
    const headers = {...request.headers};
    const cookie = mergeCookieHeaders(request.route === 'usercontent' ? this.driveCookies(sample.url) : '', sample.cookies);
    if (cookie) headers.Cookie = cookie;
    // aria2's first request carries no Range header; make sure Google serves
    // the file to that request too (quota and warning pages only show there).
    await plainRequestCheck(sample.url, {
      signal, request: this.request, allow: this.providers.drive.allow, headers,
      onHtml: (text, info) => { const r = classifyDrivePage(text, info.url); if (r?.next) throw new DownloadError('Google Drive asked for a confirmation GOB could not complete.', {kind: 'unusable'}); }
    });
    return {...sample, headers, route: request.route};
  }

  async resolveSource(job, signal, state) {
    if (job.provider === 'google-drive') {
      const file = job.driveFile;
      if (!file?.id) throw new DownloadError('This Google Drive download is missing its file details.');
      if (this.driveApiKey && !state.metaChecked) {
        const meta = await this.driveClient().metadata(file.id, file.resourceKey, signal);
        if (meta.mimeType.startsWith('application/vnd.google-apps.')) throw new DownloadError('This Drive item is no longer a downloadable file.');
        if (meta.capabilities?.canDownload === false) throw new DownloadError('The owner has disabled downloading for this Google Drive item.');
        if (job.expectedSize !== undefined && Number(meta.size) !== job.expectedSize) throw new DownloadError('This Google Drive file changed size after the folder was listed. Saved files were kept.', {kind: 'changed'});
        Object.assign(file, {size: Number(meta.size), md5Checksum: meta.md5Checksum || file.md5Checksum || ''});
        state.metaChecked = true;
      }
      try {
        const sample = await this.probeDrive(file, {signal, route: state.route || 'usercontent'});
        return sample;
      } catch (error) {
        // Plan 5.2: if the usercontent endpoint is unusable for a file, try
        // the old API-key media route once before cooling down.
        if (error.kind === 'unusable' && (state.route || 'usercontent') === 'usercontent' && !state.triedApi && this.driveApiKey) {
          state.triedApi = true;
          state.route = 'api';
          await this.log(job, 'The normal Drive download page was unusable. Trying the Drive API route once.');
          return await this.probeDrive(file, {signal, route: 'api'});
        }
        if (error.kind === 'unusable') { state.route = 'usercontent'; error.kind = 'rate-limit'; }
        throw error;
      }
    }
    const link = this.providers.dropbox.parse(job.link);
    let last;
    for (const url of link.urls) {
      try {
        const sample = await this.probe(url, {signal, request: this.request, allow: this.providers.dropbox.allow, provider: 'Dropbox'});
        return {...sample, headers: {}};
      } catch (error) {
        if (signal?.aborted) throw error;
        last = error;
        if (error.kind !== 'permanent') break;
      }
    }
    throw last;
  }

  // Probe until the source answers or a permanent error happens.
  async checkSource(job, signal, ctx, state) {
    for (let attempt = 0; ; attempt++) {
      try {
        if (job.provider === 'google-drive') await this.driveGate(job, signal, ctx);
        return await this.resolveSource(job, signal, state);
      } catch (error) {
        if (signal.aborted) throw error;
        if (!(error instanceof DownloadError)) throw new DownloadError('The network, save drive or download history became unavailable. Saved files were kept.', {kind: 'transient'});
        if (!['transient', 'rate-limit'].includes(error.kind)) throw error;
        await this.waitAfterError(job, signal, ctx, error, attempt, 'checking the link');
      }
    }
  }

  async driveGate(job, signal, ctx) {
    if (this.gate.exhausted) throw new DownloadError('Paused by Google. Press Resume to try again.', {kind: 'google-paused'});
    if (this.gate.coolingDown) {
      const before = job.status;
      await this.gate.wait(signal, ms => {
        job.status = 'Cooling';
        job.message = `Google is rate-limiting. Retrying in ${formatCountdown(ms)}`;
        job.cooldownUntil = this.gate.until;
        ctx.report();
      });
      job.cooldownUntil = 0;
      job.status = before === 'Cooling' ? 'Checking' : before;
    }
    await this.gate.pace(signal);
  }

  async waitAfterError(job, signal, ctx, error, attempt, what) {
    if (job.provider === 'google-drive' && error.kind === 'rate-limit') {
      this.gate.trip();
      await ctx.log(`Google rate-limited ${what} (${error.message}). Cooling down; ${this.gate.inARow} cooldown(s) in a row.`);
      if (this.gate.exhausted) throw new DownloadError('Paused by Google. Press Resume to try again.', {kind: 'google-paused'});
      return; // driveGate() waits out the cooldown before the next try
    }
    if (!this.online()) {
      job.status = 'Waiting';
      job.message = 'Waiting for the network to come back…';
      ctx.report();
      while (!this.online()) await this.sleep(2000, undefined, {signal});
    }
    const seconds = backoffSeconds(attempt, error.wait);
    job.status = 'Retrying';
    job.message = `${error.message} Retrying in ${seconds}s.`;
    ctx.report();
    await ctx.log(`Problem while ${what}: ${error.message} Waiting ${seconds}s (try ${attempt + 1}).`);
    await this.sleep(seconds * 1000, undefined, {signal});
  }

  // ---- one file ----------------------------------------------------------
  partialFor(job) {
    if (job.partial) return job.partial;
    const visible = job.name.startsWith('.') ? `GOB${job.name}` : job.name;
    return path.join(job.destination, `${visible}.${job.id.slice(0, 8)}.part`);
  }

  async runFile(job, signal, ctx) {
    const started = this.now();
    let partial = this.partialFor(job);
    job.partial = partial;
    let control = `${partial}.aria2`;
    const state = {};
    await ctx.log(`--- Attempt started (${this.version}) ---`);
    try {
      await this.status(job, 'Checking', 'Checking the link and saved progress.');
      if (job.ready) { await this.finish(job, partial, signal, ctx); return; }
      if (await fileInfo(job.target)) throw new DownloadError('A file with the final name already exists in the save folder.');
      const bytes = await fileInfo(partial), checkpoint = await fileInfo(control);
      if ((bytes && !bytes.isFile()) || (checkpoint && !checkpoint.isFile())) throw new DownloadError('The working file path is occupied by something unexpected.');
      let resumed = Boolean(bytes);
      let sample = await this.checkSource(job, signal, ctx, state);
      if (!resumed && !job.source && !job.rootId && !job.onePass && sample.ranges) {
        // Plan section 4: continue an unfinished GOB 1.x download of the same
        // file (same link, name and folder) instead of starting over.
        const legacy = await findLegacyPartial(job, sample);
        if (legacy) {
          partial = job.partial = legacy;
          control = `${partial}.aria2`;
          job.legacyResume = `${partial}.resume.json`;
          job.source = {total: sample.total, count: sample.count, prefix: sample.prefix, tag: sample.tag};
          resumed = true;
          await this.save(job);
          await ctx.log('Found an unfinished GOB 1.x download of this file with the same link, size and first bytes. Continuing it.');
        }
      }
      if (job.provider === 'google-drive' && job.driveFile?.size !== undefined && Number.isFinite(job.driveFile.size) && sample.total !== job.driveFile.size && this.driveApiKey) {
        throw new DownloadError('Google Drive returned a different size than its listing. Saved files were kept.', {kind: 'changed'});
      }
      if (job.expectedSize !== undefined && sample.total !== job.expectedSize) {
        throw new DownloadError(`This ${provName(job.provider)} file changed size after the folder was listed. Saved files were kept.`, {kind: 'changed'});
      }
      if (sample.zipResponse && !job.rootId && job.provider === 'dropbox' && /\/(?:scl\/fo|sh)\//.test(job.link) && !sample.ranges) {
        throw new DownloadError('Dropbox returned a folder ZIP. Paste the whole folder’s share link so GOB can download its files separately.');
      }
      if (resumed && job.source) {
        const {same, warning} = compareSource(job.source, sample);
        if (!same) throw new DownloadError('The file at this link changed since the download started. Saved progress was kept; start a new download to get the new version.', {kind: 'changed'});
        if (warning) await ctx.log(warning);
        await ctx.log('Matched the source (size and first bytes). Resuming saved progress.');
      } else if (resumed && !job.source) {
        // A partial without a recorded source cannot be trusted.
        await fs.rename(partial, `${partial}.unverified-${Date.now()}`).catch(() => {});
        await fs.rename(control, `${control}.unverified-${Date.now()}`).catch(() => {});
        resumed = false;
      }
      if (!resumed) {
        checkHeader(job.name, sample.head);
        await checkSaveLocation(job.destination, sample.total);
      }
      job.source = {total: sample.total, count: sample.count, prefix: sample.prefix, tag: sample.tag};
      job.metrics = {...(job.metrics || {}), total: sample.total};
      await this.save(job);
      await ctx.log(`Source checked. ${provName(job.provider)}, ${sample.total} bytes, ${sample.ranges ? 'resumable' : 'single stream (no ranges)'}${state.route === 'api' ? ', Drive API route' : ''}.`);

      if (sample.total === 0) {
        await fs.writeFile(partial, Buffer.alloc(0), {flag: 'w'});
        const info = await fileInfo(partial);
        job.ready = {size: 0, modified: info.mtimeMs, checkpoint: false};
        await this.save(job);
        await this.finish(job, partial, signal, ctx);
        return;
      }

      const adaptive = new Adaptive(sample.ranges && !job.onePass ? ctx.connections : 1, {now: this.now});
      let uri = sample.url, headers = sample.headers || {};
      let stream = !sample.ranges || job.onePass;
      for (let attempt = 0; ; attempt++) {
        if (job.provider === 'google-drive') await this.driveGate(job, signal, ctx);
        const mode = job.brutal ? 'Brutal' : 'Normal';
        await this.status(job, 'Downloading', `${mode} · ${adaptive.current} connection${adaptive.current === 1 ? '' : 's'}`);
        const controlHandle = {};
        let lastSave = this.now();
        const result = await transfer(this.aria, {
          uri, signal, control: controlHandle,
          options: transferOptions({dir: job.destination, out: path.basename(partial), connections: adaptive.current, speedCap: job.brutal ? 0 : job.speedCap, headers, stream, allocation: this.conf().allocation}),
          onProgress: metrics => {
            job.metrics = {...metrics, total: metrics.total || sample.total};
            const up = adaptive.tick();
            if (up) { controlHandle.setConnections?.(up); ctx.log(`No errors for a minute: stepping up to ${up} connections.`); }
            if (metrics.done > 0 && job.provider === 'google-drive') this.gate.success();
            if (this.now() - lastSave > 15000) { lastSave = this.now(); this.save(job).catch(() => {}); }
            ctx.report();
          }
        });
        if (result.status === 'complete') {
          const info = await fileInfo(partial);
          if (!info?.isFile() || info.size !== sample.total) {
            throw new DownloadError(`The final byte count did not match ${provName(job.provider)}. The partial was kept.`, {kind: 'transient'});
          }
          job.ready = {size: info.size, modified: info.mtimeMs, checkpoint: false};
          await this.save(job);
          await this.finish(job, partial, signal, ctx);
          return;
        }
        if (result.status === 'removed') signal.throwIfAborted();
        if (result.engineLost) { await ctx.log('The download engine stopped. Restarting it.'); await this.aria.start(); }
        const error = this.classifyTransfer(result, job);
        state.stuck = result.code === 1 && !(result.metrics?.done > (state.lastDone ?? -1)) ? (state.stuck || 0) + 1 : 0;
        state.lastDone = result.metrics?.done ?? state.lastDone;
        if (state.stuck >= 5) throw new DownloadError(`The download engine keeps stopping without progress (${result.message || 'unknown error'}). Saved progress was kept; press Resume to try again.`);
        await ctx.log(`Transfer stopped: aria2 ${result.code}${result.http ? `, HTTP ${result.http}` : ''}. ${result.message || ''}`.trim());
        if (error.kind === 'permanent') throw error;
        if (error.kind === 'restart-stream') {
          await ctx.log('The server stopped accepting resume requests. Starting this file again as one stream.');
          for (const p of [partial, control]) await fs.rename(p, `${p}.interrupted-${Date.now()}`).catch(() => {});
          stream = true;
          adaptive.retarget(1);
          continue;
        }
        if (error.kind === 'rate-limit') {
          const n = adaptive.error();
          await ctx.log(`Server asked GOB to slow down: using ${n} connections for a while.`);
        }
        await this.waitAfterError(job, signal, ctx, error, attempt, 'downloading');
        // Reopen the link and confirm it is still the same file.
        const fresh = await this.checkSource(job, signal, ctx, state);
        const {same, warning} = compareSource(job.source, fresh);
        if (!same) throw new DownloadError('The file at this link changed during the download. Saved progress was kept; start a new download to get the new version.', {kind: 'changed'});
        if (warning) await ctx.log(warning);
        uri = fresh.url;
        headers = fresh.headers || {};
        if (fresh.ranges && stream && !job.onePass && !(await fileInfo(control))) { stream = false; adaptive.retarget(ctx.connections); }
      }
    } catch (error) {
      const reason = signal.aborted ? abortReason(signal) : null;
      job.metrics = {...(job.metrics || {}), speed: 0, connections: 0};
      if (reason) {
        const status = reason === 'hold' ? 'Queued' : reason === 'shutdown' ? 'Interrupted' : 'Paused';
        const message = reason === 'hold' ? 'Waiting to continue.' : reason === 'shutdown' ? 'GOB was closed. It continues next time.' : 'Paused. Progress is saved.';
        await ctx.log(`Stopped: ${message}`);
        await this.status(job, status, message);
        return;
      }
      if (error?.kind === 'quota') {
        await ctx.log(`Result: ${error.message}`);
        // Drive lab: say whether the user's Google login was used, so a stale
        // sign-in is easy to spot ("Sign in again" in Settings).
        const signed = job.provider === 'google-drive' && Boolean(this.driveCookies(USERCONTENT));
        await ctx.log(`Google sign-in used: ${signed ? 'yes' : 'no'}.`);
        await this.status(job, 'Quota', signed
          ? 'Quota (retry later). Google refused this file even with your Google login. If this keeps happening, sign in again in Settings.'
          : 'Quota (retry later). Google limits how often popular files can be downloaded.');
        if (ctx.topLevel) this.notify('fail', 'Google Drive quota', job.name);
        return;
      }
      if (error?.kind === 'google-paused') {
        job.pausedByGoogle = true;
        await ctx.log(`Result: ${error.message}`);
        await this.status(job, 'Paused', 'Paused by Google, press Resume to try again.');
        return;
      }
      const message = error instanceof DownloadError ? error.message : 'The network, save drive or download history became unavailable. Saved files were kept.';
      await ctx.log(`Result: ${message}${error instanceof DownloadError ? '' : ` (${error?.code || error?.message || 'error'})`}`);
      await this.status(job, 'Failed', message);
      if (ctx.topLevel) this.notify('fail', 'Download needs attention', `${job.name}: ${message}`);
    } finally {
      await ctx.log(`Attempt ended after ${Math.round((this.now() - started) / 1000)}s.`);
    }
  }

  classifyTransfer(result, job) {
    const {code, http, message} = result;
    if (code === 9) return new DownloadError('The save drive ran out of space. Free up space, then press Resume.');
    if ([13, 16, 17, 18].includes(code)) return new DownloadError(`GOB could not write the file in the save folder (aria2 ${code}). Check the folder and press Resume.`);
    if (code === 8) return new DownloadError('Resume not supported.', {kind: 'restart-stream'});
    if (http === 429 || http === 503 || code === 29) return new DownloadError(`${provName(job.provider)} asked GOB to slow down.`, {http, kind: 'rate-limit'});
    if (job.provider === 'google-drive' && http === 403) return new DownloadError('Google refused the transfer (HTTP 403).', {http, kind: 'rate-limit'});
    // 404/403 from a transfer: reprobe decides whether it is permanent.
    return new DownloadError(message ? `The connection was interrupted (${message.replace(/\.$/, '')}).` : 'The connection was interrupted.', {http, kind: 'transient'});
  }

  async finish(job, partial, signal, ctx) {
    signal.throwIfAborted();
    await this.status(job, 'Verifying', 'Checking the downloaded file.');
    const matchesReady = info => info?.isFile() && info.size === job.ready.size && info.mtimeMs === job.ready.modified;
    const final = await fileInfo(job.target);
    if (final) {
      if (!job.ready.verified || !matchesReady(final)) throw new DownloadError('A file with the final name already exists in the save folder.');
    } else {
      if (!matchesReady(await fileInfo(partial))) throw new DownloadError('The finished partial file changed or disappeared before it was checked.');
      if (!job.ready.verified) {
        await verifyPrefix(partial, job.source);
        const md5 = job.provider === 'google-drive' ? job.driveFile?.md5Checksum : '';
        const progress = label => done => { job.message = `${label} ${Math.floor(done / Math.max(1, job.ready.size) * 100)}%`; ctx.report(); };
        if (/^[a-f0-9]{32}$/i.test(md5 || '')) {
          const digest = await digestFile(partial, 'md5', signal, progress('Checking MD5'));
          if (digest !== md5.toLowerCase()) throw new DownloadError('Google Drive’s MD5 check did not match. The partial was kept for inspection.', {kind: 'changed'});
          await ctx.log('Google Drive MD5 matched.');
        }
        if (job.checksum) {
          const digest = await digestFile(partial, 'sha256', signal, progress('Checking SHA-256'));
          if (digest !== job.checksum) throw new DownloadError('SHA-256 did not match. The partial was kept.', {kind: 'changed'});
          await ctx.log('SHA-256 matched.');
        }
        if (!matchesReady(await fileInfo(partial))) throw new DownloadError('The finished partial changed while it was checked.');
        job.ready.verified = true;
        await this.save(job);
      }
      signal.throwIfAborted();
      await this.publish(partial, job.target).catch(error => {
        if (error instanceof DownloadError) throw error;
        throw new DownloadError('The verified file could not be given its final name. Check the save folder and press Resume.');
      });
      const info = await fileInfo(job.target);
      job.ready.modified = info?.mtimeMs ?? job.ready.modified;
    }
    await fs.unlink(`${partial}.aria2`).catch(() => {});
    if (job.legacyResume) await fs.unlink(job.legacyResume).catch(() => {});
    job.metrics = {done: job.ready.size, total: job.ready.size, speed: 0, connections: 0};
    job.finished = iso();
    await ctx.log(`Result: Completed. Saved ${job.ready.size} verified bytes.`);
    await this.status(job, 'Completed', 'Verified and saved.');
    if (ctx.topLevel) this.notify('finish', 'Download finished', job.name);
  }

  // ---- folders -------------------------------------------------------------
  async listFolder(job, signal, ctx) {
    for (let attempt = 0; ; attempt++) {
      try {
        if (job.provider === 'google-drive') {
          const root = {original: job.link, folder: true, id: job.driveRoot.id, resourceKey: job.driveRoot.resourceKey};
          if (this.gate.coolingDown) await this.driveGate(job, signal, ctx);
          return await discoverGoogleDriveFolder(root, {client: this.driveClient(), signal, onProgress: p => { job.message = p.message; ctx.report(); }});
        }
        return await this.providers.dropbox.list(job.link, {signal, request: this.request, sleep: this.sleep, onProgress: p => { job.message = p.message; ctx.report(); }});
      } catch (error) {
        if (signal.aborted) throw error;
        if (!(error instanceof DownloadError) || !['transient', 'rate-limit'].includes(error.kind)) throw error;
        await this.waitAfterError(job, signal, ctx, error, attempt, 'listing the folder');
      }
    }
  }

  async runFolder(job, signal) {
    const started = this.now();
    const ctx = {report: () => this.changed(), log: m => this.log(job, m)};
    const children = new JobStore(this.store.file(job.id, 'children'));
    await this.log(job, `--- Folder attempt started (${this.version}). Output: ${job.folderOutput === 'zip' ? 'one verified ZIP' : 'normal folder'}. ---`);
    try {
      if (job.folderOutput === 'zip' && this.matchesFinished(job.archiveReady, await fileInfo(job.target))) {
        await this.status(job, 'Completed', 'Verified ZIP saved.');
        return;
      }
      if (!job.listed) {
        await this.status(job, 'Listing', 'Listing every file and subfolder first.');
        const manifest = await this.listFolder(job, signal, ctx);
        signal.throwIfAborted();
        const unsupported = manifest.files.filter(e => e.state === 'Needs export' || e.state === 'Unavailable');
        if (unsupported.length) {
          const docs = unsupported.filter(e => e.state === 'Needs export').length;
          throw new DownloadError(`The folder has ${unsupported.length} item${unsupported.length === 1 ? '' : 's'} GOB cannot download (${docs} Google Docs/Sheets/Slides${unsupported.length - docs ? `, ${unsupported.length - docs} with downloading disabled` : ''}). No files were started.`);
        }
        const files = manifest.files.filter(e => e.state !== 'Skipped');
        if (job.provider === 'google-drive' && !this.driveApiKey) {
          // Page listing has no sizes for some items; the probe fills them in.
          for (const f of files) if (!Number.isSafeInteger(f.size)) f.size = 0;
        }
        job.entries = files.map(e => ({id: randomUUID(), local: e.local, remote: e.remote, size: e.size, url: e.url, driveId: e.id, md5Checksum: e.md5Checksum || '', resourceKey: e.resourceKey || '', mimeType: e.mimeType}));
        job.directories = manifest.directories.map(d => ({local: d.local}));
        await children.init();
        for (const entry of job.entries) {
          if (entry.local.split('/').some(p => !p || p === '.' || p === '..' || p.includes('\\'))) throw new DownloadError('The folder listing contains an unsafe path.');
          const target = path.join(job.folderRoot, ...entry.local.split('/'));
          const child = {
            id: entry.id, rootId: job.id, created: job.created, name: path.basename(target), destination: path.dirname(target), target,
            provider: job.provider, kind: 'file', link: entry.url || job.link, brutal: job.brutal, connections: job.connections,
            speedCap: job.speedCap, status: 'Queued', message: '', remote: entry.remote,
            expectedSize: job.provider === 'google-drive' && !this.driveApiKey ? undefined : entry.size,
            driveFile: job.provider === 'google-drive' ? {id: entry.driveId, name: path.basename(target), mimeType: entry.mimeType, size: entry.size, md5Checksum: entry.md5Checksum, resourceKey: entry.resourceKey} : undefined
          };
          await children.create(child);
        }
        job.listed = true;
        job.fileCount = job.entries.length;
        job.metrics = {done: 0, total: job.entries.reduce((s, e) => s + (e.size || 0), 0), speed: 0, connections: 0};
        await this.save(job);
        await this.log(job, `Full listing saved: ${job.entries.length} files, ${job.directories.length} subfolders.`);
      }
      const kids = new Map((await children.loadAll()).map(c => [c.id, c]));
      const ordered = job.entries.map(e => kids.get(e.id));
      if (ordered.some(c => !c)) throw new DownloadError('The saved folder list is damaged. Remove this download and start it again.');
      await fs.mkdir(job.folderRoot, {recursive: true});
      await assertRealDirectory(job.folderRoot);
      for (const d of job.directories || []) {
        const dir = path.join(job.folderRoot, ...d.local.split('/'));
        await fs.mkdir(dir, {recursive: true});
        await assertRealDirectory(dir);
      }
      for (const child of ordered) {
        await fs.mkdir(child.destination, {recursive: true});
        await assertRealDirectory(child.destination);
        // Drive lab: a file the lab verified (MD5) and then deleted to save
        // disk stays done; it must never download again.
        if (child.status === 'Completed' && child.labRemoved) continue;
        if (child.status === 'Completed' && !this.matchesFinished(child.ready, await fileInfo(child.target))) {
          child.status = 'Queued'; child.ready = undefined; child.message = 'The finished file changed or is missing; downloading it again.';
          await children.save(child);
        }
      }
      const c = this.conf();
      const parallel = folderParallel({brutal: job.brutal, provider: job.provider, files: c.folderFiles});
      const perFile = job.connections || (job.provider === 'google-drive' ? (job.brutal ? 4 : LIMITS.drive.connections) : job.brutal ? LIMITS.brutalConnections : c.connections);
      const aggregate = () => {
        let done = 0, speed = 0, conns = 0, total = 0;
        const view = [];
        for (const child of ordered) {
          const size = child.expectedSize ?? child.source?.total ?? child.driveFile?.size ?? 0;
          total += size;
          done += child.status === 'Completed' ? size : Math.min(size || Infinity, child.metrics?.done || 0);
          if (child.status === 'Downloading') { speed += child.metrics?.speed || 0; conns += child.metrics?.connections || 0; }
          if (view.length < 500) view.push({id: child.id, name: child.remote || child.name, size, status: child.status, message: child.message, done: child.status === 'Completed' ? size : child.metrics?.done || 0});
        }
        job.metrics = {done, total, speed, connections: conns};
        job.completedFiles = ordered.filter(ch => ch.status === 'Completed').length;
        job.failedFiles = ordered.filter(ch => ['Failed', 'Quota'].includes(ch.status)).length;
        const cooling = ordered.find(ch => ch.status === 'Cooling');
        this.views.set(job.id, {children: view, cooldownUntil: cooling ? this.gate.until : 0, coolingMessage: cooling?.message || ''});
        this.changed();
      };
      await this.status(job, 'Downloading', `Downloading up to ${parallel} files at once.`);
      const queue = ordered.filter(ch => ch.status !== 'Completed' && ch.status !== 'Failed' && ch.status !== 'Quota');
      let cursor = 0, active = 0, googlePaused = false;
      const worker = async () => {
        while (cursor < queue.length && !signal.aborted && !googlePaused) {
          const child = queue[cursor++];
          active++;
          const remaining = queue.length - cursor + active;
          const connections = folderAllocation({brutal: job.brutal, perFile, active: Math.min(parallel, remaining)});
          const index = job.entries.findIndex(e => e.id === child.id) + 1;
          const childCtx = {
            connections, topLevel: false, report: aggregate,
            log: m => this.log(job, `File ${index}/${ordered.length} (${child.remote || child.name}): ${m}`)
          };
          const store = {save: rec => children.save(rec)};
          const proxy = Object.create(this, {
            save: {value: rec => { rec.updated = iso(); return store.save(rec); }},
            status: {value: async (rec, status, message, extra = {}) => { Object.assign(rec, {status, message}, extra); await store.save(rec); aggregate(); }},
            log: {value: (rec, m) => childCtx.log(m)}
          });
          try { await this.runFile.call(proxy, child, signal, childCtx); }
          finally { active--; }
          // Drive lab only (dev builds): free the disk once Google's MD5 matched.
          if (this.labDeleteVerified && child.status === 'Completed' && job.provider === 'google-drive' && /^[a-f0-9]{32}$/i.test(child.driveFile?.md5Checksum || '')) {
            await fs.rm(child.target, {force: true});
            child.labRemoved = true;
            await children.save(child);
            await childCtx.log('Lab: MD5 verified; file deleted to save disk space.');
          }
          if (child.status === 'Paused' && child.pausedByGoogle) googlePaused = true;
          aggregate();
        }
      };
      aggregate();
      await Promise.all(Array.from({length: Math.min(parallel, Math.max(1, queue.length))}, () => worker()));
      aggregate();
      if (signal.aborted) {
        const reason = abortReason(signal);
        const status = reason === 'hold' ? 'Queued' : reason === 'shutdown' ? 'Interrupted' : 'Paused';
        await this.status(job, status, status === 'Paused' ? `Paused. ${job.completedFiles}/${ordered.length} files done; progress is saved.` : 'Waiting to continue.');
        return;
      }
      if (googlePaused) {
        job.pausedByGoogle = true;
        await this.status(job, 'Paused', 'Paused by Google, press Resume to try again.');
        return;
      }
      const failed = ordered.filter(ch => ch.status === 'Failed');
      const quota = ordered.filter(ch => ch.status === 'Quota');
      const unfinished = ordered.filter(ch => ch.status !== 'Completed');
      if (unfinished.length) {
        const parts = [`${job.completedFiles}/${ordered.length} files verified.`];
        if (quota.length) parts.push(`${quota.length} hit Google’s download quota (retry later).`);
        if (failed.length) parts.push(`${failed.length} failed: ${failed[0].message}`);
        const status = !failed.length && quota.length ? 'Quota' : 'Failed';
        await this.status(job, status, `${parts.join(' ')} Use Retry for the missing files.`);
        await this.log(job, `Result: ${job.message}`);
        this.notify('fail', 'Folder needs attention', `${job.name}: ${job.message}`);
        return;
      }
      let message = `All ${ordered.length} files verified and saved.`;
      if (job.folderOutput === 'zip') {
        await this.status(job, 'Verifying', 'All files verified. Building and checking the ZIP…');
        message = await this.createFolderZip(job, ordered, signal);
      }
      job.finished = iso();
      await this.status(job, 'Completed', message);
      await this.log(job, `Result: ${message}`);
      this.notify('finish', 'Folder download finished', job.name);
    } catch (error) {
      if (signal.aborted) {
        const reason = abortReason(signal);
        await this.status(job, reason === 'hold' ? 'Queued' : reason === 'shutdown' ? 'Interrupted' : 'Paused', 'Paused. Progress is saved.');
        return;
      }
      if (error?.kind === 'google-paused') {
        job.pausedByGoogle = true;
        await this.status(job, 'Paused', 'Paused by Google, press Resume to try again.');
        return;
      }
      const message = error instanceof DownloadError ? error.message : `The folder could not finish (${error?.code || 'error'}). Saved files were kept.`;
      await this.log(job, `Result: ${message}`);
      await this.status(job, 'Failed', message);
      this.notify('fail', 'Folder needs attention', `${job.name}: ${message}`);
    } finally {
      await this.log(job, `Folder attempt ended after ${Math.round((this.now() - started) / 1000)}s.`);
    }
  }

  async createFolderZip(job, children, signal) {
    const existing = await fileInfo(job.target);
    if (existing) {
      if (this.matchesFinished(job.archiveReady, existing)) return 'Verified ZIP saved.';
      throw new DownloadError('A file already exists where the ZIP should be saved. The downloaded folder was kept.');
    }
    for (const child of children) {
      if (!this.matchesFinished(child.ready, await fileInfo(child.target))) throw new DownloadError('A finished folder file changed or is missing. No ZIP was made; the folder was kept.');
    }
    await assertRealDirectory(job.folderRoot);
    const total = job.entries.reduce((s, e) => s + (e.size || 0), 0);
    await checkSaveLocation(job.destination, total);
    const temporary = path.join(job.destination, `${job.name}.${job.id.slice(0, 8)}.assembling`);
    await fs.unlink(temporary).catch(() => {});
    const dirs = new Set();
    for (const d of job.directories || []) dirs.add(d.local);
    const entries = [];
    for (const dir of [...dirs].sort()) entries.push({name: `${dir}/`, directory: true});
    for (const e of job.entries) entries.push({name: e.local, file: path.join(job.folderRoot, ...e.local.split('/'))});
    try {
      await writeZip(temporary, entries, {signal, onProgress: done => { job.message = `Building ZIP ${Math.floor(done / Math.max(1, total) * 100)}%`; this.changed(); }});
      job.message = 'Checking the ZIP…';
      this.changed();
      const names = await verifyZip(temporary, {signal});
      if (names.length !== entries.length) throw new Error('ZIP entry count mismatch.');
      await this.publish(temporary, job.target);
    } catch (error) {
      await fs.unlink(temporary).catch(() => {});
      if (signal.aborted) throw error;
      throw new DownloadError('The ZIP could not be built or failed its check. Your downloaded folder was kept.');
    }
    const info = await fileInfo(job.target);
    job.archiveReady = {verified: true, size: info.size, modified: info.mtimeMs};
    await this.save(job);
    // Remove the staging copy only after the ZIP is verified and published.
    let cleanup = '';
    try {
      for (const e of job.entries) await fs.unlink(path.join(job.folderRoot, ...e.local.split('/')));
      for (const dir of [...dirs].sort((a, b) => b.split('/').length - a.split('/').length)) await fs.rmdir(path.join(job.folderRoot, ...dir.split('/')));
      await fs.rmdir(job.folderRoot);
    } catch { cleanup = ' The unpacked files were kept because they could not be removed safely.'; }
    return `All ${children.length} files verified and saved as one ZIP.${cleanup}`;
  }
}

export {UUID};
