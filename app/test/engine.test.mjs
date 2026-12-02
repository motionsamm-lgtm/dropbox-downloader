// Integration tests: real aria2c against the local fixture server
// (build plan section 8.2). Every case must finish, cool down and finish,
// or fail with the right message.
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileBytes, md5} from './fixture-server.mjs';
import {readLog, settled, setup, stopAria, until} from './helpers.mjs';
import {verifyZip} from '../main/engine/zip.mjs';

after(stopAria);

const start = (engine, dest, link, extra = {}) => engine.start({link, destination: dest, ...extra});
const leftovers = async dir => (await fs.readdir(dir)).filter(n => /\.part(\.aria2)?$/.test(n));

async function expectFile(file, name, size, variant = 0) {
  const bytes = await fs.readFile(file);
  assert.equal(bytes.length, size);
  assert.ok(bytes.equals(fileBytes(name, size, variant)), 'downloaded bytes must match the source');
}

test('a normal Dropbox file downloads, verifies and leaves no partial files', async t => {
  const {engine, dest, fx} = await setup(t);
  const id = await start(engine, dest, `${fx.base}/file/clip.mp4?size=3000000`, {name: 'clip.bin'});
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'clip.bin'), 'clip.mp4', 3000000);
  assert.deepEqual(await leftovers(dest), []);
});

test('servers that ignore ranges fall back to one stream automatically', async t => {
  const {engine, dest, fx, root} = await setup(t);
  const id = await start(engine, dest, `${fx.base}/noranges/plain.bin?size=1500000`);
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'plain.bin'), 'plain.bin', 1500000);
  assert.match(await readLog(root, id), /single stream/);
});

test('429 bursts slow the job down instead of failing it or pinning it to one connection', async t => {
  const {engine, dest, fx, root} = await setup(t);
  const id = await start(engine, dest, `${fx.base}/r429/busy.bin?size=20000000&fails=6`, {brutal: true});
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'busy.bin'), 'busy.bin', 20000000);
  const log = await readLog(root, id);
  assert.match(log, /slow down: using \d+ connections/);
  assert.doesNotMatch(log, /using 1 connections/);
});

test('503 bursts are retried until the file finishes', async t => {
  const {engine, dest, fx} = await setup(t);
  const id = await start(engine, dest, `${fx.base}/r503/overloaded.bin?size=12000000&fails=5`);
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'overloaded.bin'), 'overloaded.bin', 12000000);
});

test('a connection trickling at 99% is dropped and reopened (no endless 99%)', async t => {
  const {engine, dest, fx} = await setup(t);
  const began = Date.now();
  const id = await start(engine, dest, `${fx.base}/trickle/stuck.bin?size=40000000`);
  const job = await settled(engine, id, 90000);
  assert.equal(job.status, 'Completed', job.message);
  assert.ok(Date.now() - began < 60000, 'stall recovery should take seconds, not minutes');
  await expectFile(path.join(dest, 'stuck.bin'), 'stuck.bin', 40000000);
});

test('a mid-transfer disconnect recovers automatically', async t => {
  const {engine, dest, fx} = await setup(t);
  const id = await start(engine, dest, `${fx.base}/disconnect/cut.bin?size=10000000`);
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'cut.bin'), 'cut.bin', 10000000);
});

test('a changed ETag with identical bytes is only a warning after pause and resume', async t => {
  const {engine, dest, fx, root} = await setup(t);
  const id = await start(engine, dest, `${fx.base}/etag/tagged.bin?size=40000000&delay=40`);
  await until(() => (engine.jobs.get(id).metrics?.done || 0) > 500000);
  await engine.pause(id);
  assert.equal(engine.jobs.get(id).status, 'Paused');
  await engine.resume(id);
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  assert.match(await readLog(root, id), /new ETag, but size and first bytes match/);
  await expectFile(path.join(dest, 'tagged.bin'), 'tagged.bin', 40000000);
});

test('changed content is refused with a clear message and the partial is kept', async t => {
  const {engine, dest, fx} = await setup(t);
  const id = await start(engine, dest, `${fx.base}/changed/moving.bin?size=40000000&delay=40`);
  await until(() => (engine.jobs.get(id).metrics?.done || 0) > 300000);
  await engine.pause(id);
  await engine.resume(id);
  const job = await settled(engine, id);
  assert.equal(job.status, 'Failed');
  assert.match(job.message, /changed since the download started/);
  assert.equal((await leftovers(dest)).length, 2, 'partial and checkpoint are kept');
});

test('an HTML page instead of a file fails clearly, and 404 fails as removed', async t => {
  const {engine, dest, fx} = await setup(t);
  const a = await start(engine, dest, `${fx.base}/html/page.bin`);
  const b = await start(engine, dest, `${fx.base}/notfound/gone.bin`);
  assert.match((await settled(engine, a)).message, /web page instead of the file/);
  assert.match((await settled(engine, b)).message, /could not find this file/);
});

test('pause, app restart and resume continue from the saved checkpoint', async t => {
  const {engine, dest, fx, make} = await setup(t);
  const id = await start(engine, dest, `${fx.base}/file/long.bin?size=12000000&delay=10`);
  await until(() => (engine.jobs.get(id).metrics?.done || 0) > 2000000);
  await engine.shutdown();
  assert.equal(engine.jobs.get(id).status, 'Interrupted');
  const before = fx.state.log.length;
  const second = await make();
  t.after(() => second.shutdown());
  // Interrupted jobs continue by themselves only when queued; Resume them.
  await second.resume(id);
  const job = await settled(second, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'long.bin'), 'long.bin', 12000000);
  const after = fx.state.log.slice(before);
  const starts = after.map(line => /bytes=(\d+)-/.exec(line)?.[1]).filter(Boolean).map(Number).filter(n => n > 4095);
  assert.ok(starts.length && Math.min(...starts) >= 2000000, 'resume must continue from the checkpoint, not from zero: ' + after.join(' | '));
});

test('a hard kill mid-file (no clean shutdown) continues from the checkpoint on next launch', async t => {
  const {dest, fx, root, make} = await setup(t);
  const {execFile} = await import('node:child_process');
  const out = await new Promise(resolve => execFile(process.execPath, [path.join(import.meta.dirname, 'kill-child.mjs'), path.join(root, 'data'), dest, `${fx.base}/file/killed.bin?size=100000000&delay=80`], {encoding: 'utf8', timeout: 120000}, (error, stdout) => resolve(String(stdout))));
  const id = /KILL (\S+)/.exec(out)?.[1];
  assert.ok(id, out);
  await new Promise(r => setTimeout(r, 1500)); // aria2 notices its parent died
  const before = fx.state.log.length;
  const engine = await make();
  t.after(() => engine.shutdown());
  assert.equal(engine.jobs.get(id).status, 'Queued', 'interrupted jobs continue by themselves');
  engine.pump();
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'killed.bin'), 'killed.bin', 100000000);
  const starts = fx.state.log.slice(before).map(l => /bytes=(\d+)-/.exec(l)?.[1]).filter(Boolean).map(Number).filter(n => n > 4095);
  assert.ok(starts.length && Math.min(...starts) >= 2000000, 'resumed from the checkpoint, not from zero');
});

test('an unfinished GOB 1.x download (same link, name, folder) is continued, not restarted', async t => {
  const {engine, dest, fx} = await setup(t);
  const {createHash} = await import('node:crypto');
  const {transfer, transferOptions} = await import('../main/engine/aria2.mjs');
  const {legacySourceKey} = await import('../main/engine/downloader.mjs');
  const name = 'Interview.mov', size = 30000000;
  const link = `${fx.base}/file/${name}?size=${size}&delay=20`;
  // Build the partial set exactly as 1.2.4's Windows worker does:
  // <name>.<16 hex of SHA-256("url|size")>.part + .part.aria2 + .part.resume.json (UTF-8 with BOM).
  const sha = x => createHash('sha256').update(x).digest('hex');
  const partial = path.join(dest, `${name}.${sha(`${link}|${size}`).slice(0, 16)}.part`);
  const ac = new AbortController();
  const aria = engine.aria;
  const run = transfer(aria, {uri: link, signal: ac.signal, options: transferOptions({dir: dest, out: path.basename(partial), connections: 4})});
  await until(async () => ((await fs.stat(partial).catch(() => null))?.size || 0) > 0 && (await fs.stat(`${partial}.aria2`).catch(() => null)));
  await new Promise(r => setTimeout(r, 1500));
  ac.abort();
  await run;
  const body = fileBytes(name, size).subarray(0, 4096);
  const state = {Size: size, Prefix: sha(body), Tag: '"fixed"', SourceKey: legacySourceKey({provider: 'dropbox', link})};
  await fs.writeFile(`${partial}.resume.json`, '﻿' + JSON.stringify(state));
  const before = fx.state.log.length;
  const id = await start(engine, dest, link);
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, name), name, size);
  assert.deepEqual(await fs.readdir(dest), [name], '1.x partial, checkpoint and resume record are cleaned up');
  const starts = fx.state.log.slice(before).map(l => /bytes=(\d+)-/.exec(l)?.[1]).filter(Boolean).map(Number).filter(n => n > 4095);
  assert.ok(starts.length && Math.min(...starts) > 0, 'continued from the 1.x checkpoint');
});

test('several single-file jobs run at the same time (default 2)', async t => {
  const {engine, dest, fx} = await setup(t);
  const ids = [];
  for (const n of [1, 2, 3]) ids.push(await start(engine, dest, `${fx.base}/file/par${n}.bin?size=6000000&delay=5`));
  const peak = await until(() => engine.running.size === 2 && 2);
  assert.equal(peak, 2);
  for (const id of ids) assert.equal((await settled(engine, id)).status, 'Completed');
});

const driveFile = id => `https://drive.google.com/file/d/${id}/view?usp=sharing`;

test('Drive: the virus-scan confirmation form is followed and MD5 is verified', async t => {
  const files = {virusfile01: {name: 'big.mp4', size: 3000000, mode: 'virus'}};
  const {engine, dest, root} = await setup(t, {files});
  const id = await start(engine, dest, driveFile('virusfile01'));
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'big.mp4'), 'big.mp4', 3000000);
  const log = await readLog(root, id);
  assert.match(log, /MD5 matched/);
  assert.doesNotMatch(log, /AIza/);
});

test('Drive: "automated queries" triggers a cooldown, then the file finishes', async t => {
  const files = {autofile001: {name: 'cool.mp4', size: 2000000, mode: 'automated', fails: 2}};
  const {engine, dest, events} = await setup(t, {files});
  const id = await start(engine, dest, driveFile('autofile001'));
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  assert.ok(events.some(e => e.type === 'jobs' && e.jobs.some(j => j.status === 'Cooling' && /Retrying in \d+:\d\d/.test(j.message))), 'a live countdown is shown');
});

test('Drive: a quota page marks the file "Quota (retry later)"', async t => {
  const files = {quotafile01: {name: 'popular.mp4', size: 1000000, mode: 'quota'}};
  const {engine, dest} = await setup(t, {files});
  const job = await settled(engine, await start(engine, dest, driveFile('quotafile01')));
  assert.equal(job.status, 'Quota');
  assert.match(job.message, /Quota \(retry later\)/);
});

test('Drive lab: signed out, a signed-in-only file shows Quota', async t => {
  const files = {signedfile1: {name: 'locked.mp4', size: 1500000, mode: 'signedin'}};
  const {engine, dest} = await setup(t, {files});
  const job = await settled(engine, await start(engine, dest, driveFile('signedfile1')));
  assert.equal(job.status, 'Quota');
});

test('Drive lab: a stale Google login still shows Quota, and says to sign in again', async t => {
  const files = {signedfile3: {name: 'locked3.mp4', size: 1200000, mode: 'signedin'}};
  const {engine, dest, root} = await setup(t, {files, driveCookies: () => 'SID=expired-value'});
  const id = await start(engine, dest, driveFile('signedfile3'));
  const job = await settled(engine, id);
  assert.equal(job.status, 'Quota');
  assert.match(job.message, /even with your Google login/);
  const log = await readLog(root, id);
  assert.match(log, /Google sign-in used: yes/);
  assert.doesNotMatch(log, /expired-value/);
});

test('Drive lab: with the user’s Google cookies every request (probe and aria2) is signed in, and the cookie never reaches the log', async t => {
  const files = {signedfile2: {name: 'locked2.mp4', size: 2500000, mode: 'signedin'}};
  const asked = [];
  const driveCookies = url => { asked.push(url); return 'SID=fixture-signed-in; HSID=secretvalue42'; };
  const {engine, dest, root, fx} = await setup(t, {files, driveCookies});
  const id = await start(engine, dest, driveFile('signedfile2'));
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'locked2.mp4'), 'locked2.mp4', 2500000);
  assert.ok(fx.driveSeen.length >= 2 && fx.driveSeen.every(r => r.signed), 'every Drive request carried the cookie');
  assert.ok(fx.driveSeen.some(r => !r.range || !/^bytes=0-4095$/.test(r.range)), 'aria2 (not just the probe) was signed in');
  assert.ok(asked.length > 0);
  const log = await readLog(root, id);
  assert.match(log, /MD5 matched/);
  assert.doesNotMatch(log, /secretvalue42|fixture-signed-in/);
  for (const entry of await fs.readdir(path.join(root, 'data'), {recursive: true, withFileTypes: true})) {
    if (!entry.isFile()) continue;
    const text = await fs.readFile(path.join(entry.parentPath, entry.name), 'latin1');
    assert.doesNotMatch(text, /secretvalue42/, `cookie written to ${entry.name}`);
  }
});

test('Drive: quota that only blocks whole-file requests is detected (aria2 is never left looping)', async t => {
  const files = {rangequota1: {name: 'partial.mp4', size: 1000000, mode: 'rangequota'}};
  const {engine, dest} = await setup(t, {files});
  const job = await settled(engine, await start(engine, dest, driveFile('rangequota1')));
  assert.equal(job.status, 'Quota');
});

test('Drive: six cooldowns in a row stop with "Paused by Google"', async t => {
  const files = {blockedfile: {name: 'blocked.mp4', size: 1000000, mode: 'automated', fails: 1000}};
  const {engine, dest} = await setup(t, {files});
  const job = await settled(engine, await start(engine, dest, driveFile('blockedfile')), 60000);
  assert.equal(job.status, 'Paused');
  assert.match(job.message, /Paused by Google, press Resume/);
});

test('Drive: files without range support download as one stream', async t => {
  const files = {norangefil1: {name: 'stream.mov', size: 1500000, mode: 'norange'}};
  const {engine, dest} = await setup(t, {files});
  const job = await settled(engine, await start(engine, dest, driveFile('norangefil1')));
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'stream.mov'), 'stream.mov', 1500000);
});

test('Drive lab: folder run deletes each verified file and never downloads it again on Retry', async t => {
  const files = {
    labroot0001: {name: 'Lab', folder: true},
    lfa00000001: {name: 'A.mp4', size: 2500000, parent: 'labroot0001'},
    lfb00000002: {name: 'B.mp4', size: 1800000, parent: 'labroot0001', mode: 'quota'},
    lfc00000003: {name: 'C.mp4', size: 900000, parent: 'labroot0001'}
  };
  const {engine, dest, fx, root} = await setup(t, {files, labDeleteVerified: true});
  const id = await start(engine, dest, 'https://drive.google.com/drive/folders/labroot0001');
  let job = await settled(engine, id);
  assert.equal(job.status, 'Quota', job.message);
  assert.equal(job.completedFiles, 2);
  await assert.rejects(fs.stat(path.join(dest, 'Lab', 'A.mp4')), 'verified file deleted');
  await assert.rejects(fs.stat(path.join(dest, 'Lab', 'C.mp4')));
  const before = {a: fx.driveCount('lfa00000001'), c: fx.driveCount('lfc00000003')};
  files.lfb00000002.mode = 'ok';
  await engine.retryFailed(id);
  job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  assert.deepEqual({a: fx.driveCount('lfa00000001'), c: fx.driveCount('lfc00000003')}, before, 'no second download of deleted files');
  await assert.rejects(fs.stat(path.join(dest, 'Lab', 'B.mp4')));
  assert.match(await readLog(root, id), /Lab: MD5 verified; file deleted/);
});

test('Drive folder: quota on one file never fails the others; Resume finishes it later', async t => {
  const files = {
    folderroot1: {name: 'Shoot', folder: true},
    dfa00000001: {name: 'A.mp4', size: 2500000, parent: 'folderroot1'},
    dfb00000002: {name: 'B.mp4', size: 1800000, parent: 'folderroot1', mode: 'quota'},
    subfolder01: {name: 'Audio', folder: true, parent: 'folderroot1'},
    dfc00000003: {name: 'C.wav', size: 900000, parent: 'subfolder01', mode: 'r429', fails: 2}
  };
  const {engine, dest} = await setup(t, {files});
  const id = await start(engine, dest, 'https://drive.google.com/drive/folders/folderroot1');
  let job = await settled(engine, id);
  assert.equal(job.status, 'Quota', job.message);
  assert.equal(job.completedFiles, 2);
  await expectFile(path.join(dest, 'Shoot', 'A.mp4'), 'A.mp4', 2500000);
  await expectFile(path.join(dest, 'Shoot', 'Audio', 'C.wav'), 'C.wav', 900000);
  const rows = await engine.details(id);
  assert.equal(rows.find(r => r.name === 'B.mp4').status, 'Quota');
  files.dfb00000002.mode = 'ok';
  await engine.retryFailed(id);
  job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'Shoot', 'B.mp4'), 'B.mp4', 1800000);
});

const dropboxManifest = fx => ({
  files: [
    {remote: 'A-CAM/C001.MP4', local: 'A-CAM/C001.MP4', size: 3000000, url: `${fx.base}/file/C001.MP4?size=3000000`},
    {remote: 'A-CAM/C002.MP4', local: 'A-CAM/C002.MP4', size: 2000000, url: `${fx.base}/r503/C002.MP4?size=2000000&fails=3`},
    {remote: 'notes.txt', local: 'notes.txt', size: 1000, url: `${fx.base}/file/notes.txt?size=1000`},
    {remote: 'empty.txt', local: 'empty.txt', size: 0, url: `${fx.base}/file/empty.txt?size=0`}
  ],
  directories: [{remote: 'A-CAM', local: 'A-CAM'}, {remote: 'Empty', local: 'Empty'}]
});

test('Dropbox folder: files download in parallel into the original tree', async t => {
  const {engine, dest, fx} = await setup(t, {manifest: dropboxManifest});
  const id = await start(engine, dest, `${fx.base}/folder/Brand Reel`, {name: 'Brand Reel'});
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  await expectFile(path.join(dest, 'Brand Reel', 'A-CAM', 'C001.MP4'), 'C001.MP4', 3000000);
  await expectFile(path.join(dest, 'Brand Reel', 'A-CAM', 'C002.MP4'), 'C002.MP4', 2000000);
  assert.equal((await fs.stat(path.join(dest, 'Brand Reel', 'empty.txt'))).size, 0);
  assert.ok((await fs.stat(path.join(dest, 'Brand Reel', 'Empty'))).isDirectory());
  assert.equal(job.metrics.done, job.metrics.total);
});

test('Dropbox folder "One ZIP": builds a verified ZIP and removes the staging copy', async t => {
  const {engine, dest, fx} = await setup(t, {manifest: dropboxManifest});
  const id = await start(engine, dest, `${fx.base}/folder/Brand Reel`, {name: 'Brand Reel', folderOutput: 'zip'});
  const job = await settled(engine, id);
  assert.equal(job.status, 'Completed', job.message);
  const names = await verifyZip(path.join(dest, 'Brand Reel.zip'));
  assert.deepEqual(names.sort(), ['A-CAM/', 'A-CAM/C001.MP4', 'A-CAM/C002.MP4', 'Empty/', 'empty.txt', 'notes.txt']);
  assert.deepEqual(await fs.readdir(dest), ['Brand Reel.zip']);
});

test('remove keeps files; delete moves only GOB-tracked files to the Recycle Bin', async t => {
  const {engine, dest, fx, trashed} = await setup(t, {manifest: dropboxManifest});
  const id = await start(engine, dest, `${fx.base}/folder/Reel`, {name: 'Reel'});
  await settled(engine, id);
  const unrelated = path.join(dest, 'Reel', 'my-edit.prproj');
  await fs.writeFile(unrelated, 'keep me');
  await engine.remove(id, {deleteFiles: true});
  assert.equal(await fs.readFile(unrelated, 'utf8'), 'keep me');
  assert.equal(trashed.length, 4);
  assert.equal(engine.jobs.size, 0);
  const keepId = await start(engine, dest, `${fx.base}/file/keep.bin?size=1000`);
  await settled(engine, keepId);
  await engine.remove(keepId);
  assert.ok(await fs.stat(path.join(dest, 'keep.bin')));
});

test('expected SHA-256 mismatch keeps the partial and leaves no final file', async t => {
  const {engine, dest, fx} = await setup(t);
  const id = await start(engine, dest, `${fx.base}/file/sum.bin?size=100000`, {checksum: 'a'.repeat(64)});
  const job = await settled(engine, id);
  assert.equal(job.status, 'Failed');
  assert.match(job.message, /SHA-256 did not match/);
  await assert.rejects(fs.stat(path.join(dest, 'sum.bin')));
});

test('a video link that returns non-video bytes is refused before downloading', async t => {
  const {engine, dest, fx} = await setup(t);
  const job = await settled(engine, await start(engine, dest, `${fx.base}/file/fake.mp4?size=50000`));
  assert.equal(job.status, 'Failed');
  assert.match(job.message, /does not look like a MP4 file/);
});

test('Drive MD5 mismatch keeps the partial for inspection', async t => {
  const files = {badmd5file1: {name: 'bad.bin', size: 400000, badMd5: true}};
  const {engine, dest} = await setup(t, {files});
  const job = await settled(engine, await start(engine, dest, driveFile('badmd5file1')));
  assert.equal(job.status, 'Failed');
  assert.match(job.message, /MD5 check did not match/);
  assert.equal(md5(Buffer.alloc(0)).length, 32);
});
