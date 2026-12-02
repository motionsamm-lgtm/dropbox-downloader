import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {parseDropboxLink} from '../main/engine/dropbox.mjs';
import {compareSource} from '../main/engine/probe.mjs';
import {Adaptive, backoffSeconds, folderAllocation, ProviderGate, formatCountdown} from '../main/engine/scheduler.mjs';
import {transferOptions, httpStatusFrom} from '../main/engine/aria2.mjs';
import {checkHeader} from '../main/engine/verify.mjs';
import {redact} from '../main/engine/util.mjs';
import {writeZip, verifyZip} from '../main/engine/zip.mjs';
import {detectLink} from '../main/engine/downloader.mjs';

test('Dropbox links: dl=1 / raw=1 modes, direct links, folders, session tokens ignored', () => {
  const link = 'https://www.dropbox.com/scl/fi/abc/test.mp4?rlkey=k&st=old&dl=0';
  assert.equal(parseDropboxLink(link).key, parseDropboxLink(link.replace('st=old', 'st=new')).key);
  assert.equal(parseDropboxLink(link).name, 'test.mp4');
  assert.match(parseDropboxLink(link).urls[0], /dl=1/);
  assert.equal(parseDropboxLink('https://www.dropbox.com/scl/fo/abc/def?rlkey=secret').folder, true);
  const nested = parseDropboxLink('https://www.dropbox.com/scl/fo/abc/def/movie.mp4?rlkey=secret');
  assert.equal(nested.urls.length, 2);
  assert.match(nested.urls[1], /raw=1/);
  const direct = 'https://uc123.dl.dropboxusercontent.com/cd/0/get/abc/file';
  assert.deepEqual(parseDropboxLink(direct).urls, [direct]);
  assert.throws(() => parseDropboxLink('https://www.dropbox.com.evil.test/scl/fi/a/b'));
  assert.throws(() => parseDropboxLink('http://www.dropbox.com/scl/fi/a/b.mp4'));
});

test('link auto-detect labels provider and file/folder as you type', () => {
  assert.equal(detectLink('https://www.dropbox.com/scl/fo/abc/def?rlkey=x').label, 'Dropbox folder');
  assert.equal(detectLink('https://www.dropbox.com/scl/fi/abc/a.mov?rlkey=x').label, 'Dropbox file');
  assert.equal(detectLink('https://drive.google.com/drive/folders/1hoB3-je4u8shsLj1fE5xJxiQ5N_0X2jU?usp=drive_link').label, 'Drive folder');
  assert.equal(detectLink('https://drive.google.com/file/d/1yL-YyPco2jCTfVKwykhrZbZZ6Tf4acQL/view').label, 'Drive file');
  assert.ok(detectLink('https://example.com/x').error);
  assert.equal(detectLink(''), null);
});

test('source identity: size + prefix decide; ETag change alone is a warning', () => {
  const a = {total: 10, count: 4, prefix: 'p', tag: '"1"'};
  assert.deepEqual(compareSource(a, {...a}), {same: true, warning: ''});
  const etag = compareSource(a, {...a, tag: '"2"'});
  assert.equal(etag.same, true);
  assert.match(etag.warning, /ETag/);
  assert.equal(compareSource(a, {...a, prefix: 'q'}).same, false);
  assert.equal(compareSource(a, {...a, total: 11}).same, false);
});

test('adaptive connections halve (min 2), step up by 2 after 60 s, never pin to 1', () => {
  let now = 0;
  const a = new Adaptive(16, {now: () => now});
  assert.equal(a.error(), 8);
  assert.equal(a.error(), 4);
  assert.equal(a.error(), 2);
  assert.equal(a.error(), 2);
  now += 59000; assert.equal(a.tick(), 0);
  now += 2000; assert.equal(a.tick(), 4);
  now += 61000; assert.equal(a.tick(), 6);
  const one = new Adaptive(1, {now: () => now});
  assert.equal(one.error(), 1);
});

test('backoff grows to a 60 s cap and honours Retry-After', () => {
  const zero = () => 0;
  assert.equal(backoffSeconds(0, 0, zero), 3);
  assert.equal(backoffSeconds(3, 0, zero), 24);
  assert.equal(backoffSeconds(20, 0, zero), 60);
  assert.equal(backoffSeconds(0, 90, zero), 90);
});

test('Drive cooldown steps 2 -> 5 -> 15 -> 30 minutes and exhausts after 6 in a row', () => {
  let now = 0;
  const g = new ProviderGate({now: () => now});
  const lengths = [];
  for (let i = 0; i < 6; i++) { const until = g.trip(); lengths.push((until - now) / 60000); now = until; }
  assert.deepEqual(lengths, [2, 5, 15, 30, 30, 30]);
  assert.ok(g.exhausted);
  g.success();
  assert.ok(!g.exhausted);
  assert.equal(formatCountdown(272000), '4:32');
});

test('folder connection budget is shared between parallel files', () => {
  assert.equal(folderAllocation({brutal: false, perFile: 8, active: 3}), 5);
  assert.equal(folderAllocation({brutal: true, perFile: 16, active: 4}), 6);
  assert.equal(folderAllocation({brutal: false, perFile: 8, active: 1}), 8);
});

test('aria2 options include the stall fix and resumable settings', () => {
  const o = transferOptions({dir: 'D:/x', out: 'a.part', connections: 8, headers: {Cookie: 'a=b'}});
  assert.equal(o['lowest-speed-limit'], '20K');
  assert.equal(o['max-tries'], '0');
  assert.equal(o.split, '8');
  assert.equal(o['min-split-size'], '8M');
  assert.equal(o['always-resume'], 'true');
  assert.deepEqual(o.header, ['Cookie: a=b']);
  const capped = transferOptions({dir: 'x', out: 'y', speedCap: 5});
  assert.equal(capped['max-download-limit'], '5M');
  assert.equal(capped['lowest-speed-limit'], '0');
  assert.equal(httpStatusFrom('The response status is not successful. status=429'), 429);
});

test('container header checks catch error pages saved as video or ZIP', () => {
  assert.doesNotThrow(() => checkHeader('a.mp4', '0000001c667479704d534e56'));
  assert.throws(() => checkHeader('a.mp4', '3c21646f63747970652068746d6c3e'), /does not look like/);
  assert.throws(() => checkHeader('a.zip', '3c21646f63747970652068746d6c3e'), /ZIP/);
  assert.doesNotThrow(() => checkHeader('a.braw', '3c21646f63747970652068746d6c3e'));
});

test('logs never contain share links or API keys', () => {
  const text = redact("Failed https://www.dropbox.com/scl/fi/x?rlkey=secret key AIzaSyA0123456789abcdefghijklmno at 'C:\\Users\\Sam\\x'");
  assert.doesNotMatch(text, /dropbox\.com|AIza|Users/);
});

test('ZIP writer output passes our verifier and the system unzip tool', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gob-zip-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  await fs.mkdir(path.join(root, 'src', 'Ä-cam'), {recursive: true});
  await fs.writeFile(path.join(root, 'src', 'Ä-cam', 'clip.mp4'), Buffer.alloc(300000, 7));
  await fs.writeFile(path.join(root, 'src', 'empty.txt'), '');
  const zip = path.join(root, 'out.zip');
  await writeZip(zip, [
    {name: 'Ä-cam/', directory: true},
    {name: 'Ä-cam/clip.mp4', file: path.join(root, 'src', 'Ä-cam', 'clip.mp4')},
    {name: 'empty.txt', file: path.join(root, 'src', 'empty.txt')}
  ]);
  assert.deepEqual(await verifyZip(zip), ['Ä-cam/', 'Ä-cam/clip.mp4', 'empty.txt']);
  // Independent reader: Python's zipfile checks every CRC.
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const listing = execFileSync(python, ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("|".join(z.namelist()))', zip], {encoding: 'utf8', env: {...process.env, PYTHONIOENCODING: 'utf-8'}});
  assert.equal(listing.trim(), 'Ä-cam/|Ä-cam/clip.mp4|empty.txt');
  const bytes = await fs.readFile(zip);
  bytes[200] ^= 0xff;
  await fs.writeFile(zip, bytes);
  await assert.rejects(verifyZip(zip), /CRC/);
});
