// aria2c daemon wrapper. One aria2c process per app, controlled over its
// local JSON-RPC interface (never console scraping). Every transfer is one
// aria2 download (gid); progress is polled with tellStatus.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

export class Aria2Error extends Error {}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.unref();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const {port} = server.address();
    server.close(() => resolve(port));
  });
});

// Global options. Per-transfer options are passed to addUri.
export function daemonArgs({port, secret, pid = process.pid}) {
  return [
    '--no-conf=true', '--enable-rpc=true', '--rpc-listen-all=false', `--rpc-listen-port=${port}`,
    `--rpc-secret=${secret}`, '--rpc-max-request-size=4M', `--stop-with-process=${pid}`,
    '--max-concurrent-downloads=64', '--auto-save-interval=5', '--save-not-found=false',
    '--console-log-level=error', '--enable-color=false', '--show-console-readout=false',
    '--summary-interval=0', '--max-download-result=500', '--disable-ipv6=false',
    '--check-certificate=true', '--deferred-input=true'
  ];
}

// Per-transfer options (section 5.3 of the build plan).
export function transferOptions({dir, out, connections = 8, speedCap = 0, headers = {}, stream = false, allocation = 'none', lowestSpeed = '20K'}) {
  const n = String(Math.max(1, Math.min(16, Math.floor(connections) || 1)));
  const options = {
    dir, out,
    'max-connection-per-server': stream ? '1' : n, split: stream ? '1' : n,
    'min-split-size': '8M',
    'lowest-speed-limit': speedCap ? '0' : lowestSpeed,
    'max-tries': '0', 'retry-wait': '3', timeout: '20', 'connect-timeout': '10',
    'file-allocation': allocation,
    continue: 'true', 'always-resume': stream ? 'false' : 'true',
    'allow-overwrite': 'false', 'auto-file-renaming': 'false',
    'stream-piece-selector': 'geom', 'uri-selector': 'adaptive',
    'remote-time': 'false', 'content-disposition-default-utf8': 'true',
    'http-accept-gzip': 'false', 'max-file-not-found': '3',
    'max-resume-failure-tries': '0'
  };
  if (speedCap) options['max-download-limit'] = `${Math.max(1, Math.floor(speedCap))}M`;
  const header = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
  if (header.length) options.header = header;
  return options;
}

export class Aria2 {
  constructor({binary, spawnImpl = spawn, log = () => {}}) {
    Object.assign(this, {binary, spawnImpl, log});
    this.child = null;
    this.ready = null;
  }

  async start() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        this.port = await freePort();
        this.secret = randomBytes(24).toString('hex');
        const child = this.spawnImpl(this.binary, daemonArgs({port: this.port, secret: this.secret}), {stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true});
        this.child = child;
        let exited = false, stderr = '';
        child.stderr?.setEncoding('utf8');
        child.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
        child.once('exit', () => { exited = true; if (this.child === child) { this.child = null; this.ready = null; } });
        child.once('error', () => { exited = true; });
        for (let i = 0; i < 50 && !exited; i++) {
          try { await this.call('aria2.getVersion'); return; } catch { await delay(100); }
        }
        try { child.kill(); } catch {}
        this.log(`aria2 did not start (attempt ${attempt + 1}). ${stderr.trim().slice(-300)}`);
      }
      this.ready = null;
      throw new Aria2Error('The download engine (aria2) could not start.');
    })();
    return this.ready;
  }

  async call(method, ...params) {
    const response = await fetch(`http://127.0.0.1:${this.port}/jsonrpc`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: randomBytes(6).toString('hex'), method, params: [`token:${this.secret}`, ...params]}),
      signal: AbortSignal.timeout(10000)
    });
    const data = await response.json();
    if (data.error) throw new Aria2Error(data.error.message || 'aria2 RPC error');
    return data.result;
  }

  async add(uri, options) { await this.start(); return this.call('aria2.addUri', [uri], options); }
  status(gid) {
    return this.call('aria2.tellStatus', gid, ['gid', 'status', 'totalLength', 'completedLength', 'downloadSpeed', 'connections', 'errorCode', 'errorMessage']);
  }
  change(gid, options) { return this.call('aria2.changeOption', gid, options); }
  async remove(gid) {
    try { await this.call('aria2.forceRemove', gid); } catch {}
    for (let i = 0; i < 100; i++) {
      let s;
      try { s = await this.status(gid); } catch { break; }
      if (['removed', 'complete', 'error'].includes(s.status)) break;
      await delay(100);
    }
    await this.call('aria2.removeDownloadResult', gid).catch(() => {});
  }

  async stop() {
    const child = this.child;
    if (!child) return;
    try { await this.call('aria2.shutdown'); } catch {}
    for (let i = 0; i < 50 && this.child === child; i++) await delay(100);
    if (this.child === child) { try { child.kill(); } catch {} }
  }
}

export function httpStatusFrom(message = '') {
  const m = String(message).match(/status=(\d{3})\b/i) || String(message).match(/\bHTTP\s*(\d{3})\b/i);
  return m ? Number(m[1]) : 0;
}

// Run one aria2 transfer to completion, error, or abort. Resolves to
// {status:'complete'|'error'|'removed', code, http, message, metrics}.
// `control.setConnections(n)` may be called while running.
export async function transfer(aria, {uri, options, signal, onProgress = () => {}, pollMs = 500, stallMs = 90000, control = {}}) {
  signal?.throwIfAborted();
  const gid = await aria.add(uri, options);
  let lastDone = -1, lastMove = Date.now(), metrics = null;
  control.setConnections = async n => {
    const value = String(Math.max(1, Math.min(16, n)));
    await aria.change(gid, {split: value, 'max-connection-per-server': value}).catch(() => {});
  };
  control.setSpeedCap = async mb => {
    await aria.change(gid, {'max-download-limit': mb ? `${mb}M` : '0'}).catch(() => {});
  };
  try {
    while (true) {
      if (signal?.aborted) {
        await aria.remove(gid);
        return {status: 'removed', metrics};
      }
      let s;
      try { s = await aria.status(gid); }
      catch (error) {
        if (!aria.child) return {status: 'error', code: 1, http: 0, message: 'The download engine stopped unexpectedly.', metrics, engineLost: true};
        await delay(pollMs);
        continue;
      }
      const done = Number(s.completedLength) || 0;
      metrics = {done, total: Number(s.totalLength) || 0, speed: Number(s.downloadSpeed) || 0, connections: Number(s.connections) || 0};
      if (done !== lastDone) { lastDone = done; lastMove = Date.now(); }
      if (s.status === 'complete') { onProgress({...metrics, speed: 0}); return {status: 'complete', metrics}; }
      if (s.status === 'error' || s.status === 'removed') {
        await aria.call('aria2.removeDownloadResult', gid).catch(() => {});
        return {status: 'error', code: Number(s.errorCode) || 1, http: httpStatusFrom(s.errorMessage), message: s.errorMessage || '', metrics};
      }
      onProgress(metrics);
      // Watchdog: aria2 normally reopens slow connections itself
      // (--lowest-speed-limit); this catches a transfer that makes no
      // progress at all for a long time.
      if (s.status === 'active' && Date.now() - lastMove > stallMs) {
        await aria.remove(gid);
        return {status: 'error', code: 2, http: 0, message: 'No data arrived for a long time.', metrics, stalled: true};
      }
      await delay(pollMs, undefined, {signal}).catch(() => {});
    }
  } finally {
    control.setConnections = async () => {};
    control.setSpeedCap = async () => {};
  }
}
