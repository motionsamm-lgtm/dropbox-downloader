// Build GOB 2.0 release files.
//   node scripts/build.mjs win   -> dist/GOB-Setup.exe, dist/GOB.exe (same file), dist/GOB-Windows-Portable.zip
//   node scripts/build.mjs mac   -> dist/GOB-Mac-Apple-Silicon.zip or dist/GOB-Mac-Intel.zip
// The Drive API key comes from GOB_DRIVE_API_KEY (repo secret in CI) and is
// written only into the packaged app, never committed.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {build, Platform, Arch} from 'electron-builder';

const target = process.argv[2];
const root = path.join(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const key = process.env.GOB_DRIVE_API_KEY || '';
if (key && !/^AIza[0-9A-Za-z_-]{20,}$/.test(key)) throw new Error('GOB_DRIVE_API_KEY has an unexpected format.');
if (process.env.GOB_REQUIRE_KEY === '1' && !key) throw new Error('Release builds need the GOB_DRIVE_API_KEY secret.');
const configFile = path.join(root, 'main', 'build-config.json');
await fs.writeFile(configFile, JSON.stringify({driveApiKey: key}));

try {
  await fs.rm(dist, {recursive: true, force: true});
  if (target === 'win') {
    await build({targets: Platform.WINDOWS.createTarget('dir', Arch.x64), projectDir: root, publish: 'never'});
    const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version;
    const iscc = [process.env.ISCC, String.raw`C:\Program Files (x86)\Inno Setup 6\ISCC.exe`, String.raw`C:\Program Files\Inno Setup 6\ISCC.exe`, path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe')]
      .find(p => p && existsSync(p));
    if (!iscc) throw new Error('Inno Setup 6 (ISCC.exe) is required to build the Windows installer.');
    execFileSync(iscc, [`/DAppVersion=${version}`, path.join(root, 'installer', 'GOB-Setup.iss')], {stdio: 'inherit'});
    const setup = path.join(dist, 'GOB-Setup.exe');
    if ((await fs.stat(setup)).size >= 300 * 1024 * 1024) throw new Error('GOB-Setup.exe must stay under 300 MB for the 1.2.4 updater.');
    await fs.copyFile(setup, path.join(dist, 'GOB.exe'));
    const portable = path.join(dist, 'GOB');
    await fs.rename(path.join(dist, 'win-unpacked'), portable);
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Compress-Archive -LiteralPath '${portable}' -DestinationPath '${path.join(dist, 'GOB-Windows-Portable.zip')}' -CompressionLevel Optimal`], {stdio: 'inherit'});
    await fs.rename(portable, path.join(dist, 'win-unpacked'));
  } else if (target === 'mac') {
    // GOB_MAC_ARCH=arm64 cross-builds the Apple Silicon app on an Intel Mac.
    const macArch = process.env.GOB_MAC_ARCH || process.arch;
    if (!['arm64', 'x64'].includes(macArch)) throw new Error(`Unknown GOB_MAC_ARCH ${macArch}`);
    const arch = macArch === 'arm64' ? Arch.arm64 : Arch.x64;
    await build({targets: Platform.MAC.createTarget('dir', arch), projectDir: root, publish: 'never'});
    const out = path.join(dist, macArch === 'arm64' ? 'mac-arm64' : 'mac');
    const app = path.join(out, 'GOB.app');
    // Ad-hoc signature so the app launches on Apple Silicon and passes
    // the 1.2.4 updater's `codesign --verify --strict --deep`.
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], {stdio: 'inherit'});
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', app], {stdio: 'inherit'});
    const stage = path.join(dist, 'stage', 'GOB for Mac');
    await fs.mkdir(stage, {recursive: true});
    execFileSync('/usr/bin/ditto', [app, path.join(stage, 'GOB.app')]);
    const name = macArch === 'arm64' ? 'GOB-Mac-Apple-Silicon.zip' : 'GOB-Mac-Intel.zip';
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', stage, path.join(dist, name)]);
  } else throw new Error('Use: node scripts/build.mjs win|mac');
} finally {
  await fs.writeFile(configFile, JSON.stringify({driveApiKey: ''}));
}
