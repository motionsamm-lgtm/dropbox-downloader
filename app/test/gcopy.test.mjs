// Drive lab idea 2: temporary copy into the user's own Drive (fake server).
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createCopier} from '../main/engine/gcopy.mjs';
import {normalizeCookies, sapisidHash} from '../main/engine/gcookies.mjs';

test('SAPISIDHASH is sha1("<ts> <SAPISID> <origin>")', () => {
  const jar = normalizeCookies([{name: 'SAPISID', value: 'abc/def', domain: '.google.com', path: '/'}]);
  const expect = createHash('sha1').update('1700000000 abc/def https://drive.google.com').digest('hex');
  assert.equal(sapisidHash(jar, 'https://drive.google.com', 1700000000), `SAPISIDHASH 1700000000_${expect}`);
  assert.equal(sapisidHash([], 'https://drive.google.com', 1), '');
});

function fakeDrive({full = false} = {}) {
  const calls = [];
  const request = async (url, init) => {
    const u = new URL(url);
    calls.push({method: init.method, path: u.pathname, auth: init.headers.Authorization, rk: init.headers['X-Goog-Drive-Resource-Keys']});
    if (!/^SAPISIDHASH \d+_[0-9a-f]{40}$/.test(init.headers.Authorization)) return new Response('{}', {status: 401});
    if (init.method === 'POST' && u.pathname.endsWith('/copy')) {
      if (full) return new Response(JSON.stringify({error: {errors: [{reason: 'storageQuotaExceeded'}]}}), {status: 403});
      return new Response(JSON.stringify({id: 'copy123', md5Checksum: 'a'.repeat(32), fileSize: '42'}), {status: 200});
    }
    if (init.method === 'DELETE') return new Response(null, {status: 204});
    return new Response('{}', {status: 404});
  };
  return {calls, request};
}
const auth = () => ({authorization: `SAPISIDHASH 1700000000_${'0'.repeat(40)}`, cookie: 'SID=x; SAPISID=y'});

test('copies, then deletes only its own copy', async () => {
  const d = fakeDrive();
  const c = createCopier({request: d.request, base: 'https://fake/drive/v2internal', auth});
  const copy = await c.copy({id: 'orig1', name: 'C1461.MP4', resourceKey: 'rk'});
  assert.deepEqual(copy, {id: 'copy123', md5Checksum: 'a'.repeat(32), size: 42});
  assert.equal(d.calls[0].rk, 'orig1/rk');
  assert.deepEqual(c.pending(), ['copy123']);
  await assert.rejects(c.remove('orig1'), /did not create/);
  await c.remove('copy123');
  assert.deepEqual(c.pending(), []);
  assert.deepEqual(d.calls.map(x => `${x.method} ${x.path}`), ['POST /drive/v2internal/files/orig1/copy', 'DELETE /drive/v2internal/files/copy123']);
});

test('a full Drive and a signed-out session give clear messages', async () => {
  await assert.rejects(createCopier({request: fakeDrive({full: true}).request, base: 'https://fake', auth}).copy({id: 'x'}), /Drive is full/);
  await assert.rejects(createCopier({request: fakeDrive().request, base: 'https://fake', auth: () => ({})}).copy({id: 'x'}), /Sign in to Google/);
});
