// Fetch the official aria2 1.37.0 Windows build and verify its SHA-256.
// (macOS aria2c is compiled from the verified source tarball in CI; see
// .github/workflows/gob-release.yml.)
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const url = 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip';
const sha = '67d015301eef0b612191212d564c5bb0a14b5b9c4796b76454276a4d28d9b288';
const out = path.join(import.meta.dirname, '..', 'resources', 'bin', 'win');
if (await fs.stat(path.join(out, 'aria2c.exe')).catch(() => null)) { console.log('aria2c.exe already present'); process.exit(0); }
let bytes;
for (let attempt = 1; !bytes; attempt++) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`aria2 download failed: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (attempt >= 5) throw error;
    console.log(`${error.message}; retrying (${attempt}/5)`);
    await new Promise(r => setTimeout(r, attempt * 5000));
  }
}
if (createHash('sha256').update(bytes).digest('hex') !== sha) throw new Error('aria2 archive checksum mismatch');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gob-aria2-'));
const zip = path.join(temp, 'aria2.zip');
await fs.writeFile(zip, bytes);
execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', temp]);
await fs.mkdir(out, {recursive: true});
const dir = path.join(temp, 'aria2-1.37.0-win-64bit-build1');
await fs.copyFile(path.join(dir, 'aria2c.exe'), path.join(out, 'aria2c.exe'));
await fs.copyFile(path.join(dir, 'COPYING'), path.join(out, 'aria2-COPYING.txt'));
await fs.rm(temp, {recursive: true, force: true});
console.log('aria2c.exe verified and installed');
