// Drive lab: Google session cookie handling (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import {cookieHeaderFor, fromFirefoxRows, isSignedIn, mergeCookieHeaders, normalizeCookies, parseCookiesTxt} from '../main/engine/gcookies.mjs';

const now = Date.parse('2026-12-02T12:00:00Z');
const future = now / 1000 + 86400;

test('keeps only Google cookies and matches them per host, path, secure and expiry', () => {
  const jar = normalizeCookies([
    {name: 'SID', value: 'a', domain: '.google.com', path: '/', secure: true, expirationDate: future},
    {name: 'OLD', value: 'x', domain: '.google.com', path: '/', expirationDate: now / 1000 - 10},
    {name: 'NID', value: 'b', domain: '.google.com', path: '/', secure: false},
    {name: 'DRV', value: 'c', domain: 'drive.google.com', hostOnly: true, path: '/u/', secure: true},
    {name: 'EVIL', value: 'z', domain: '.example.com', path: '/'},
    {name: 'FAKE', value: 'z', domain: '.notgoogle.com', path: '/'}
  ]);
  assert.deepEqual(jar.map(c => c.name), ['SID', 'OLD', 'NID', 'DRV']);
  assert.equal(cookieHeaderFor(jar, 'https://drive.usercontent.google.com/download?id=1', now), 'SID=a; NID=b');
  assert.equal(cookieHeaderFor(jar, 'https://drive.google.com/u/0/uc?id=1', now), 'DRV=c; SID=a; NID=b');
  assert.equal(cookieHeaderFor(jar, 'http://drive.google.com/u/0/uc', now), 'NID=b', 'secure cookies stay off plain http');
  assert.equal(cookieHeaderFor(jar, 'https://evil.example.com/', now), '', 'never sent outside Google');
  assert.equal(cookieHeaderFor(jar, 'https://google.com.evil.net/', now), '');
  assert.equal(isSignedIn(jar, now), true);
  assert.equal(isSignedIn(jar.filter(c => c.name !== 'SID'), now), false);
});

test('reads Netscape cookies.txt (incl. #HttpOnly_) and Firefox rows', () => {
  const txt = [
    '# Netscape HTTP Cookie File',
    '.google.com\tTRUE\t/\tTRUE\t1893456000\t__Secure-1PSID\tv1',
    '#HttpOnly_.google.com\tTRUE\t/\tTRUE\t1893456000\tHSID\tv2',
    '.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tnope',
    'garbage line'
  ].join('\r\n');
  const jar = parseCookiesTxt(txt);
  assert.deepEqual(jar.map(c => `${c.name}=${c.value}`), ['__Secure-1PSID=v1', 'HSID=v2']);
  assert.equal(isSignedIn(jar, now), true);
  const ff = fromFirefoxRows([{host: '.google.com', name: 'SID', value: 's', path: '/', expiry: future * 1000, isSecure: 1}], 17);
  assert.equal(ff[0].expires, future);
  assert.equal(isSignedIn(ff, now), true);
});

test('merges cookie headers, later values win', () => {
  assert.equal(mergeCookieHeaders('SID=a; NID=b', 'NID=c; download_warning=d'), 'SID=a; NID=c; download_warning=d');
  assert.equal(mergeCookieHeaders('', ''), '');
});
