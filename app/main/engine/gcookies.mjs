// Drive lab (experimentalDrive only): the user's own Google session cookies.
// Cookies are secrets: this module never logs or persists them. main.mjs
// keeps them encrypted with Electron safeStorage; the engine asks for the
// Cookie header of one URL at a time.

import {createHash} from 'node:crypto';

const GOOGLE = /^(?:.+\.)?(?:google\.com|googleusercontent\.com)$/i;
// Any one of these means "a Google account is signed in".
const SIGNED_IN = ['SID', '__Secure-1PSID', '__Secure-3PSID', 'OSID'];

export function isGoogleDomain(domain) {
  return GOOGLE.test(String(domain || '').replace(/^\./, ''));
}

// Normalise Electron cookies, cookies.txt rows and Firefox rows to one shape.
// Keep only Google cookies that have a name and a value.
export function normalizeCookies(list) {
  const out = [];
  for (const c of list || []) {
    if (!c || typeof c.name !== 'string' || !c.name || typeof c.value !== 'string') continue;
    const domain = String(c.domain || '').toLowerCase();
    if (!isGoogleDomain(domain)) continue;
    out.push({
      name: c.name, value: c.value,
      domain: domain.replace(/^\./, ''),
      hostOnly: c.hostOnly === true || (c.hostOnly === undefined && !domain.startsWith('.')),
      path: typeof c.path === 'string' && c.path.startsWith('/') ? c.path : '/',
      secure: c.secure === true,
      expires: Number.isFinite(c.expirationDate) ? c.expirationDate : 0   // seconds; 0 = session cookie
    });
  }
  return out;
}

export function isSignedIn(cookies, now = Date.now()) {
  return cookies.some(c => SIGNED_IN.includes(c.name) && /(?:^|\.)google\.com$/.test(c.domain) && (!c.expires || c.expires * 1000 > now));
}

const domainMatch = (host, c) => c.hostOnly ? host === c.domain : host === c.domain || host.endsWith(`.${c.domain}`);
const pathMatch = (path, cp) => path === cp || (path.startsWith(cp) && (cp.endsWith('/') || path[cp.length] === '/'));

// The Cookie header a browser would send to this URL (RFC 6265 5.4, simplified:
// longer paths first). Returns '' for non-Google hosts.
export function cookieHeaderFor(cookies, url, now = Date.now()) {
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  if (!isGoogleDomain(host)) return '';
  return cookies
    .filter(c => domainMatch(host, c) && pathMatch(u.pathname || '/', c.path) && (!c.secure || u.protocol === 'https:') && (!c.expires || c.expires * 1000 > now))
    .sort((a, b) => b.path.length - a.path.length)
    .map(c => `${c.name}=${c.value}`).join('; ');
}

// Join two Cookie headers; names in `extra` (server-set during the probe) win.
export function mergeCookieHeaders(base, extra) {
  const map = new Map();
  for (const part of [base, extra].flatMap(h => String(h || '').split(/;\s*/))) {
    const i = part.indexOf('=');
    if (i > 0) map.set(part.slice(0, i), part.slice(i + 1));
  }
  return [...map].map(([k, v]) => `${k}=${v}`).join('; ');
}

// Netscape cookies.txt (browser extensions, yt-dlp, gdown). Only Google rows are
// kept. "#HttpOnly_" prefixes are real rows.
export function parseCookiesTxt(text) {
  const rows = [];
  for (let line of String(text || '').split(/\r?\n/)) {
    if (line.startsWith('#HttpOnly_')) line = line.slice(10);
    else if (!line.trim() || line.startsWith('#')) continue;
    const f = line.split('\t');
    if (f.length < 7) continue;
    const [domain, sub, path, secure, expiry, name, ...value] = f;
    rows.push({domain, hostOnly: sub.toUpperCase() !== 'TRUE' && !domain.startsWith('.'), path, secure: secure.toUpperCase() === 'TRUE',
      expirationDate: Number(expiry) || undefined, name, value: value.join('\t')});
  }
  return normalizeCookies(rows);
}

// Firefox moz_cookies rows: {host, name, value, path, expiry, isSecure}.
// From schema 16, expiry is in milliseconds.
export function fromFirefoxRows(rows, schema = 17) {
  return normalizeCookies(rows.map(r => ({
    domain: r.host, hostOnly: !String(r.host).startsWith('.'), name: r.name, value: r.value, path: r.path,
    secure: Boolean(r.isSecure), expirationDate: Number(r.expiry) ? (schema >= 16 ? Number(r.expiry) / 1000 : Number(r.expiry)) : undefined
  })));
}

// Google's first-party web API auth header (as JDownloader's GoogleHelper and
// the Drive web client send it): "SAPISIDHASH <ts>_<sha1(ts SAPISID origin)>".
// Returns '' when no SAPISID cookie is present.
export function sapisidHash(cookies, origin = 'https://drive.google.com', nowSec = Math.floor(Date.now() / 1000)) {
  const sapisid = cookies.find(c => c.name === 'SAPISID' && /(?:^|\.)google\.com$/.test(c.domain))?.value
    || cookies.find(c => c.name === '__Secure-3PAPISID' && /(?:^|\.)google\.com$/.test(c.domain))?.value;
  if (!sapisid) return '';
  const hex = createHash('sha1').update(`${nowSec} ${sapisid} ${origin}`).digest('hex');
  return `SAPISIDHASH ${nowSec}_${hex}`;
}
