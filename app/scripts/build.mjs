// Build GOB 2.0 release files.
//   node scripts/build.mjs win   -> dist/GOB-Setup.exe, dist/GOB.exe (same file), dist/GOB-Windows-Portable.zip
//   node scripts/build.mjs mac   -> dist/GOB-Mac-Apple-Silicon.zip or dist/GOB-Mac-Intel.zip
// The Drive API key comes from GOB_DRIVE_API_KEY (repo secret in CI) and is
// written only into the packaged app, never committed.
import * as fs from 'node:fs/promises';
import path from 'node:path';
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
    await build({targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), projectDir: root, publish: 'never'});
    await fs.copyFile(path.join(dist, 'GOB-Setup.exe'), path.join(dist, 'GOB.exe'));
    const portable = path.join(dist, 'GOB');
    await fs.rename(path.join(dist, 'win-unpacked'), portable);
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Compress-Archive -LiteralPath '${portable}' -DestinationPath '${path.join(dist, 'GOB-Windows-Portable.zip')}' -CompressionLevel Optimal`], {stdio: 'inherit'});
    await fs.rename(portable, path.join(dist, 'win-unpacked'));
  } else if (target === 'mac') {
    const arch = process.arch === 'arm64' ? Arch.arm64 : Arch.x64;
    await build({targets: Platform.MAC.createTarget('dir', arch), projectDir: root, publish: 'never'});
    const out = path.join(dist, process.arch === 'arm64' ? 'mac-arm64' : 'mac');
    const app = path.join(out, 'GOB.app');
    // Ad-hoc signature so the app launches on Apple Silicon and passes
    // the 1.2.4 updater's `codesign --verify --strict --deep`.
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], {stdio: 'inherit'});
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', app], {stdio: 'inherit'});
    const stage = path.join(dist, 'stage', 'GOB for Mac');
    await fs.mkdir(stage, {recursive: true});
    execFileSync('/usr/bin/ditto', [app, path.join(stage, 'GOB.app')]);
    const name = process.arch === 'arm64' ? 'GOB-Mac-Apple-Silicon.zip' : 'GOB-Mac-Intel.zip';
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', stage, path.join(dist, name)]);
  } else throw new Error('Use: node scripts/build.mjs win|mac');
} finally {
  await fs.writeFile(configFile, JSON.stringify({driveApiKey: ''}));
}
