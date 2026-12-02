// Local fixture server that imitates Dropbox and Google Drive behaviour,
// including the failure modes GOB must survive. Bytes are deterministic
// per file name, so prefix hashes and MD5s can be checked.
import http from 'node:http';
import {createHash} from 'node:crypto';

export function fileBytes(name, size, variant = 0) {
  const out = Buffer.alloc(size);
  let block = createHash('sha256').update(`${name}:${variant}`).digest();
  for (let i = 0; i < size; i += 32) {
    block.copy(out, i, 0, Math.min(32, size - i));
    if ((i & 0xffff) === 0) block = createHash('sha256').update(block).digest();
  }
  // Look like a real MP4/MOV container unless the test wants a fake.
  if (/\.(mp4|mov|m4v)$/i.test(name) && !/fake/i.test(name) && size >= 8) out.write('ftyp', 4, 'latin1');
  return out;
}

export const md5 = buf => createHash('md5').update(buf).digest('hex');

export async function startFixture({files = {}} = {}) {
  const counters = new Map();
  const bump = key => { const n = (counters.get(key) || 0) + 1; counters.set(key, n); return n; };
  const cache = new Map();
  const bytesFor = (name, size, variant = 0) => {
    const key = `${name}:${size}:${variant}`;
    if (!cache.has(key)) cache.set(key, fileBytes(name, size, variant));
    return cache.get(key);
  };
  const state = {counters, files, log: [], trickledStarts: new Set()};

  const send = (req, res, body, {ranges = true, etag = '"fixed"', type = 'application/octet-stream', trickleFrom = -1, disconnectAt = -1, chunkDelay = Number(new URL(req.url, 'http://x').searchParams.get('delay') || 0)} = {}) => {
    const total = body.length;
    let start = 0, end = total - 1, partial = false;
    const range = req.headers.range;
    if (ranges && range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (!m) { res.writeHead(416); return res.end(); }
      start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (total === 0 || start > end) { res.writeHead(416, {'Content-Range': `bytes */${total}`}); return res.end(); }
      partial = true;
    }
    const headers = {'Content-Type': type, 'Content-Length': String(end - start + 1), 'Accept-Ranges': ranges ? 'bytes' : 'none'};
    if (etag) headers.ETag = etag;
    if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
    res.writeHead(partial ? 206 : 200, headers);
    if (req.method === 'HEAD') return res.end();
    let pos = start, timer = null, closed = false;
    res.once('close', () => { closed = true; clearTimeout(timer); });
    const pump = () => {
      if (closed) return;
      while (pos <= end) {
        if (disconnectAt >= 0 && pos >= disconnectAt) { res.destroy(); return; }
        if (trickleFrom >= 0 && pos >= trickleFrom) {
          // 1 KB/s: alive, but far too slow.
          const chunk = body.subarray(pos, Math.min(end + 1, pos + 1024));
          pos += chunk.length;
          res.write(chunk);
          timer = setTimeout(pump, 1000);
          return;
        }
        const chunk = body.subarray(pos, Math.min(end + 1, pos + 65536, disconnectAt >= 0 ? disconnectAt : Infinity, trickleFrom >= 0 ? trickleFrom : Infinity));
        pos += chunk.length;
        const ok = res.write(chunk);
        if (chunkDelay && pos <= end) { timer = setTimeout(pump, chunkDelay); return; }
        if (!ok) { res.once('drain', pump); return; }
      }
      res.end();
    };
    pump();
  };

  const html = (res, code, text) => { res.writeHead(code, {'Content-Type': 'text/html; charset=utf-8'}); res.end(text); };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture');
    const parts = url.pathname.split('/').filter(Boolean);
    state.log.push(`${req.method} ${url.pathname}${url.search} ${req.headers.range || ''}`);
    const size = Number(url.searchParams.get('size') || 256 * 1024);
    const name = parts.at(-1) || 'file';
    const mode = parts[0];
    const n = bump(`${mode}/${name}`);
    switch (mode) {
      case 'file': return send(req, res, bytesFor(name, size));
      case 'noranges': return send(req, res, bytesFor(name, size), {ranges: false});
      case 'r429': {
        const fails = Number(url.searchParams.get('fails') || 3);
        // Let the probe through, then refuse the next transfer requests.
        const skip = Number(url.searchParams.get('skip') ?? 1);
        if (n > skip && n <= skip + fails) { res.writeHead(429, {'Retry-After': '1'}); return res.end(); }
        return send(req, res, bytesFor(name, size));
      }
      case 'r503': {
        const fails = Number(url.searchParams.get('fails') || 4);
        const skip = Number(url.searchParams.get('skip') ?? 1);
        if (n > skip && n <= skip + fails) { res.writeHead(503, {'Retry-After': '1'}); return res.end(); }
        return send(req, res, bytesFor(name, size));
      }
      case 'trickle': {
        // The first connection that reaches the last 1% trickles forever.
        const body = bytesFor(name, size);
        const from = Math.floor(size * 0.99);
        const first = !state.trickledStarts.has(name);
        const start = Number(/^bytes=(\d+)-/.exec(req.headers.range || '')?.[1] || 0);
        if (first && start >= size / 2) {
          state.trickledStarts.add(name);
          return send(req, res, body, {trickleFrom: from});
        }
        return send(req, res, body);
      }
      case 'disconnect': {
        const body = bytesFor(name, size);
        if (n === 2) return send(req, res, body, {disconnectAt: Math.floor(size * 0.3)});
        return send(req, res, body);
      }
      case 'etag': return send(req, res, bytesFor(name, size), {etag: `"v${n}"`});
      case 'changed': return send(req, res, bytesFor(name, size, n > 2 ? 1 : 0));
      case 'slow': {
        // Steady, slow-ish stream so tests can pause mid-file.
        const body = bytesFor(name, size);
        res.socket.setNoDelay(true);
        const range = req.headers.range;
        if (range && /^bytes=0-4095$/.test(range)) return send(req, res, body);
        let start = 0;
        if (range) start = Number(/^bytes=(\d+)-/.exec(range)?.[1] || 0);
        res.writeHead(range ? 206 : 200, {'Content-Length': String(size - start), 'Accept-Ranges': 'bytes', ...(range ? {'Content-Range': `bytes ${start}-${size - 1}/${size}`} : {}), ETag: '"slow"'});
        let pos = start;
        const timer = setInterval(() => {
          const chunk = body.subarray(pos, Math.min(size, pos + 16384));
          pos += chunk.length;
          res.write(chunk);
          if (pos >= size) { clearInterval(timer); res.end(); }
        }, 20);
        res.once('close', () => clearInterval(timer));
        return;
      }
      case 'html': return html(res, 200, '<!doctype html><html><body>Sign in to Dropbox</body></html>');
      case 'notfound': res.writeHead(404); return res.end();
      case 'drive': return drive(req, res, url, parts, n);
      default: res.writeHead(404); res.end();
    }
  });

  // --- Google Drive imitation -------------------------------------------
  const driveFiles = files;  // id -> {name, size, mode, parent, fails}
  const driveCounters = new Map();
  const driveSeen = [];  // signedin mode: one entry per request
  const dbump = key => { const n = (driveCounters.get(key) || 0) + 1; driveCounters.set(key, n); return n; };
  function drive(req, res, url, parts) {
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (parts[1] === 'v3' && parts[2] === 'files' && parts[3]) {
      const f = driveFiles[parts[3]];
      if (!f) { res.writeHead(404, {'Content-Type': 'application/json'}); return res.end('{"error":{"message":"not found"}}'); }
      res.writeHead(200, {'Content-Type': 'application/json'});
      if (url.searchParams.get('alt') === 'media') return send(req, res, bytesFor(f.name, f.size));
      return res.end(JSON.stringify(meta(parts[3], f)));
    }
    if (parts[1] === 'v3' && parts[2] === 'files') {
      const parent = /'([^']+)' in parents/.exec(url.searchParams.get('q') || '')?.[1];
      const list = Object.entries(driveFiles).filter(([, f]) => f.parent === parent).map(([id, f]) => meta(id, f));
      res.writeHead(200, {'Content-Type': 'application/json'});
      return res.end(JSON.stringify({files: list}));
    }
    if (parts[1] === 'download') {
      const id = url.searchParams.get('id');
      const f = driveFiles[id];
      if (!f) return html(res, 404, '<html><title>Google Drive - 404</title></html>');
      const count = dbump(id);
      const body = bytesFor(f.name, f.size);
      switch (f.mode) {
        case 'virus':
          if (!url.searchParams.get('uuid')) {
            return html(res, 200, `<!DOCTYPE html><html><head><title>Google Drive - Virus scan warning</title></head><body><div class="uc-main"><p class="uc-warning-caption">Google Drive can't scan this file for viruses.</p><form id="download-form" action="${origin}/drive/download" method="get"><input type="submit" id="uc-download-link" value="Download anyway"/><input type="hidden" name="id" value="${id}"><input type="hidden" name="export" value="download"><input type="hidden" name="confirm" value="t"><input type="hidden" name="uuid" value="0a1b2c3d-uuid"></form></div></body></html>`);
          }
          return send(req, res, body, {etag: ''});
        case 'automated':
          if (count <= (f.fails ?? 1)) return html(res, 403, '<html><body>We\'re sorry... but your computer or network may be sending automated queries. To protect our users, we can\'t process your request right now.</body></html>');
          return send(req, res, body, {etag: ''});
        case 'quota':
          return html(res, 200, '<html><head><title>Google Drive - Quota exceeded</title></head><body><p>Sorry, you can\'t view or download this file at this time.</p><p>Too many users have viewed or downloaded this file recently. Please try accessing the file again later.</p></body></html>');
        case 'rangequota': {
          // Small ranges served, whole-file requests get the quota page.
          const r = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
          if (r && Number(r[2]) - Number(r[1]) < 100000) return send(req, res, body, {etag: ''});
          return html(res, 200, '<html><head><title>Google Drive - Quota exceeded</title></head><body><p>Too many users have viewed or downloaded this file recently.</p></body></html>');
        }
        case 'signedin': {
          // Drive lab: quota page for anonymous requests (every request,
          // ranged or not); the file for requests carrying the signed-in cookie.
          const signed = /(?:^|;\s*)SID=fixture-signed-in(?:;|$)/.test(req.headers.cookie || '');
          driveSeen.push({id, signed, range: req.headers.range || ''});
          if (signed) return send(req, res, body, {etag: ''});
          return html(res, 200, '<html><head><title>Google Drive - Quota exceeded</title></head><body><p>Too many users have viewed or downloaded this file recently.</p></body></html>');
        }
        case 'norange':
          return send(req, res, body, {ranges: false, etag: ''});
        case 'r429':
          if (count > 1 && count <= 1 + (f.fails ?? 2)) { res.writeHead(429, {'Retry-After': '1'}); return res.end(); }
          return send(req, res, body, {etag: ''});
        default:
          return send(req, res, body, {etag: ''});
      }
    }
    res.writeHead(404); res.end();
  }
  const meta = (id, f) => f.folder
    ? {id, name: f.name, mimeType: 'application/vnd.google-apps.folder', capabilities: {canDownload: true}}
    : {id, name: f.name, mimeType: f.mime || 'video/mp4', size: String(f.size), md5Checksum: f.badMd5 ? '0'.repeat(32) : md5(bytesFor(f.name, f.size)), capabilities: {canDownload: true}};

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, state, bytesFor, driveSeen, driveCount: id => driveCounters.get(id) || 0,
    close: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(() => resolve()); })
  };
}
