// Drive lab: the Google session store (fake safeStorage, no Electron).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createGoogleSession} from '../main/google-session.mjs';

// Reversible stand-in for safeStorage that makes plain text impossible to grep.
const fakeSafe = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: s => Buffer.from(s, 'utf8').map(b => b ^ 0x5a),
  decryptString: b => Buffer.from(b).map(x => x ^ 0x5a).toString('utf8')
});
const txt = '.google.com\tTRUE\t/\tTRUE\t1893456000\tSID\tsecretSID123\n.google.com\tTRUE\t/\tTRUE\t1893456000\tHSID\th\n';

test('stores only an encrypted blob, reloads it, and Sign out deletes it', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gob-gs-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'google-session.bin');
  const now = () => Date.parse('2026-12-02T12:00:00Z');
  const a = createGoogleSession({file, safeStorage: fakeSafe(), now});
  assert.equal((await a.load()).signedIn, false);
  assert.deepEqual(await a.importCookiesTxt(txt), {signedIn: true, source: 'cookies.txt', count: 2});
  assert.doesNotMatch(await fs.readFile(file, 'latin1'), /secretSID123/);
  assert.equal(a.cookiesFor('https://drive.usercontent.google.com/download?id=x'), 'SID=secretSID123; HSID=h');
  assert.equal(a.cookiesFor('https://example.com/'), '');

  const b = createGoogleSession({file, safeStorage: fakeSafe(), now});
  assert.equal((await b.load()).signedIn, true, 'survives a restart');
  assert.equal(b.cookiesFor('https://drive.google.com/uc?id=x'), 'SID=secretSID123; HSID=h');

  assert.equal((await b.signOut()).signedIn, false);
  assert.equal(b.cookiesFor('https://drive.google.com/uc?id=x'), '');
  await assert.rejects(fs.stat(file));
});

test('refuses to store when safeStorage is unavailable or no account is signed in', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gob-gs-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'google-session.bin');
  await assert.rejects(createGoogleSession({file, safeStorage: fakeSafe(false)}).importCookiesTxt(txt), /cannot store/);
  await assert.rejects(createGoogleSession({file, safeStorage: fakeSafe()}).importCookiesTxt('.google.com\tTRUE\t/\tTRUE\t1893456000\tNID\tx\n'), /No signed-in Google account/);
  await assert.rejects(fs.stat(file));
});
