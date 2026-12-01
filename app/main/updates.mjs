// GitHub release updater. Same manifest (releases/latest/download/
// gob-update.json) and platform keys as GOB 1.2.4, so 1.2.4 installs can
// update to 2.0 and 2.0 can update itself. Every download is checked
// against the manifest's size and SHA-256 before anything is installed.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

export const REPO = 'motionsamm-lgtm/dropbox-downloader';
export const manifestURL = `https://github.com/${REPO}/releases/latest/download/gob-update.json`;

export function newer(a, b) {
  if (!/^\d+\.\d+\.\d+$/.test(a) || !/^\d+\.\d+\.\d+$/.test(b)) return false;
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

export function platformKey(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  return null;
}

export function selectUpdate(manifest, platform, current) {
  if (!manifest || !newer(manifest.version, current)) return null;
  const asset = manifest.assets?.[platform];
  if (!asset || !/^[a-f0-9]{64}$/.test(asset.sha256) || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 400 * 1024 * 1024) {
    throw new Error('Invalid update manifest.');
  }
  const url = new URL(asset.url);
  if (url.origin !== 'https://github.com' || !url.pathname.startsWith(`/${REPO}/releases/download/`) || url.username || url.password) {
    throw new Error('Invalid update address.');
  }
  const expected = platform === 'windows' ? /\/GOB(?:-Setup)?\.exe$/ : /\/GOB-Mac-(?:Apple-Silicon|Intel)\.zip$/;
  if (!expected.test(url.pathname)) throw new Error('Invalid update file.');
  return {...asset, version: manifest.version};
}

export async function checkUpdate(platform, current, request = fetch) {
  const response = await request(manifestURL, {signal: AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error('Updates are unavailable right now.');
  const body = await response.text();
  if (body.length > 65536) throw new Error('Invalid update manifest.');
  return selectUpdate(JSON.parse(body), platform, current);
}

export async function downloadUpdate(asset, directory, request = fetch, onProgress = () => {}) {
  await fs.mkdir(directory, {recursive: true, mode: 0o700});
  const target = path.join(directory, asset.url.endsWith('.exe') ? `GOB-Setup-${asset.version || 'update'}.exe` : 'GOB-update.zip');
  const temporary = `${target}.tmp`;
  const response = await request(asset.url, {signal: AbortSignal.timeout(600000)});
  if (!response.ok || !response.body) throw new Error('The update download failed.');
  const digest = createHash('sha256');
  const fd = await fs.open(temporary, 'w', 0o600);
  let size = 0;
  try {
    for await (const bytes of response.body) {
      size += bytes.length;
      if (size > asset.size) throw new Error('The update is larger than expected.');
      digest.update(bytes);
      await fd.write(bytes);
      onProgress(size / asset.size);
    }
    await fd.sync();
  } finally { await fd.close(); }
  if (size !== asset.size || digest.digest('hex') !== asset.sha256) {
    await fs.unlink(temporary).catch(() => {});
    throw new Error('Update verification failed. Your installed app was kept.');
  }
  await fs.rm(target, {force: true});
  await fs.rename(temporary, target);
  return target;
}
