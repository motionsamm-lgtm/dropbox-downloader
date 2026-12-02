import {createHash} from 'node:crypto';
import * as fs from 'node:fs/promises';

export const MiB = 1024 ** 2;
export const iso = () => new Date().toISOString();
export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const fileInfo = p => fs.lstat(p).catch(e => { if (e.code !== 'ENOENT') throw e; return null; });

// kind: 'permanent' | 'transient' | 'rate-limit' | 'quota' | 'changed' | 'unusable' | 'pause'
export class DownloadError extends Error {
  constructor(message, {http = 0, wait = 0, kind = 'permanent', code = 0} = {}) {
    super(message);
    Object.assign(this, {http, wait, kind, code});
  }
}

// Share links and API keys are secrets: never write them to logs.
export function redact(text) {
  return String(text)
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[key]')
    .replace(/'(?:[A-Za-z]:\\|\/)[^']*'/g, "'[local path]'");
}

export function retryAfterSeconds(value, now = Date.now()) {
  if (!value) return 0;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
}

export const samePath = (a, b) => process.platform === 'win32'
  ? a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()
  : a.normalize('NFC') === b.normalize('NFC');

export function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${units[i]}`;
}
