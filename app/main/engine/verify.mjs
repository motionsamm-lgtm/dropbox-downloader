// Verification and safe publication: prefix hash, container headers,
// MD5/SHA-256, final rename with Windows sharing-violation retries, and
// save-location checks (free space, FAT32 4 GB limit, links).
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import * as fs from 'node:fs/promises';
import {execFile} from 'node:child_process';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {DownloadError, fileInfo, samePath, sha256} from './util.mjs';

export async function verifyPrefix(file, sample) {
  if (!sample?.count) return;
  const fd = await fs.open(file, 'r');
  try {
    const bytes = Buffer.alloc(sample.count);
    const {bytesRead} = await fd.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== bytes.length || sha256(bytes) !== sample.prefix) {
      throw new DownloadError('The downloaded file does not match the source. The partial was kept.', {kind: 'changed'});
    }
  } finally { await fd.close(); }
}

export async function digestFile(file, algorithm, signal, onProgress = () => {}) {
  const digest = createHash(algorithm);
  let done = 0, last = 0;
  for await (const chunk of createReadStream(file, {signal, highWaterMark: 4 * 1024 * 1024})) {
    digest.update(chunk);
    done += chunk.length;
    if (done - last > 64 * 1024 * 1024) { last = done; onProgress(done); }
  }
  return digest.digest('hex').toLowerCase();
}

const videoAtoms = new Set(['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot', 'uuid', 'junk']);
// headHex: first 16 bytes of the source, as hex. Rejects an obviously wrong
// payload (for example an error page) for container formats we know.
export function checkHeader(name, headHex) {
  if (!headHex || headHex.length < 16) return;
  const head = Buffer.from(headHex, 'hex');
  const ext = path.extname(name).toLowerCase();
  if (['.mp4', '.mov', '.m4v', '.m4a', '.3gp'].includes(ext) && head.length >= 8) {
    const atom = head.subarray(4, 8).toString('latin1');
    if (!videoAtoms.has(atom)) throw new DownloadError(`The source does not look like a ${ext.slice(1).toUpperCase()} file. Nothing was saved.`, {kind: 'unusable'});
  }
  if (ext === '.zip' && !['504b0304', '504b0506', '504b0708'].includes(head.subarray(0, 4).toString('hex'))) {
    throw new DownloadError('The source does not look like a ZIP file. Nothing was saved.', {kind: 'unusable'});
  }
}

const transientFs = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);
// Rename without replacing an existing file; retry on Windows sharing
// violations (antivirus, indexer, preview handlers holding the file).
export async function publish(from, to, {attempts = 40, wait = 250} = {}) {
  for (let i = 0; ; i++) {
    if (await fileInfo(to)) throw new DownloadError('The final filename is already in use.');
    try { await fs.rename(from, to); return; }
    catch (error) {
      if (!transientFs.has(error.code) || i >= attempts) throw error;
      await delay(wait);
    }
  }
}

const exec = (file, args) => new Promise(resolve => {
  execFile(file, args, {windowsHide: true, timeout: 15000}, (error, stdout) => resolve(error ? '' : String(stdout)));
});
const fsTypeCache = new Map();
export async function fileSystemType(dir) {
  if (process.platform === 'win32') {
    const root = path.parse(path.resolve(dir)).root;
    if (!fsTypeCache.has(root)) {
      const out = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[IO.DriveInfo]::new('${root.replace(/'/g, "''")}').DriveFormat`]);
      fsTypeCache.set(root, out.trim().toUpperCase());
    }
    return fsTypeCache.get(root);
  }
  if (process.platform === 'darwin') {
    const out = await exec('/sbin/mount', []);
    let best = '', type = '';
    for (const line of out.split('\n')) {
      const m = / on (.+?) \(([^,)]+)/.exec(line);
      if (m && (dir === m[1] || dir.startsWith(m[1].endsWith('/') ? m[1] : m[1] + '/')) && m[1].length > best.length) { best = m[1]; type = m[2]; }
    }
    return type.toUpperCase();
  }
  return '';
}

export async function checkSaveLocation(dir, size) {
  const space = await fs.statfs(dir).catch(() => null);
  if (space && Number(space.bavail) * Number(space.bsize) < size) {
    throw new DownloadError('The save drive does not have enough free space for this download. Free up space or choose another folder.', {code: 9});
  }
  if (size >= 4 * 1024 ** 3) {
    const type = await fileSystemType(dir);
    if (['FAT32', 'FAT', 'MSDOS'].includes(type)) {
      throw new DownloadError('This file is 4 GB or larger and the save drive uses FAT32, which cannot store it. Choose an NTFS, exFAT or APFS drive.');
    }
  }
}

// Refuse folders that are, or pass through, a symbolic link or junction
// (reparse point) after the save folder was chosen.
export async function assertRealDirectory(dir) {
  const info = await fileInfo(dir);
  if (!info?.isDirectory() || info.isSymbolicLink()) throw new DownloadError('A save folder was replaced by a link. Files were kept.');
  const real = await fs.realpath(dir);
  if (!samePath(real, dir)) throw new DownloadError('A save folder contains a substituted link or junction. Files were kept.');
}
