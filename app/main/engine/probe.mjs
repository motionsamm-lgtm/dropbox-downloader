// Range probe: confirm the link returns real file bytes (not a web page),
// read the total size and the SHA-256 of the first bytes, and learn whether
// the server honours byte ranges.
import {mergeCookieHeaders} from './gcookies.mjs';
import {DownloadError, retryAfterSeconds, sha256} from './util.mjs';

const MAX_HTML = 1024 * 1024;

async function readText(response, limit = MAX_HTML) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (size < limit) {
      const {value, done} = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).subarray(0, limit).toString('utf8');
}

// onHtml(text, {url, status, cookies}) returns {next: url} to follow a
// confirmation form, or throws a classified DownloadError.
export async function probe(url, {signal, request = fetch, allow = () => true, headers = {}, provider = 'Dropbox', onHtml, timeoutMs = 25000, cookiesFor} = {}) {
  const timeout = AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(timeoutMs)]);
  let current = new URL(url);
  let start = current.href;
  const cookies = new Map();
  const cookieHeader = () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  for (let hop = 0; hop <= 12; hop++) {
    if (!allow(current)) throw new DownloadError('The share link redirected outside its verified download hosts.');
    let response;
    try {
      response = await request(current, {
        redirect: 'manual', signal: timeout,
        headers: (() => {
          // cookiesFor(url) gives the signed-in user's cookies for this exact
          // host (Drive lab); server-set cookies from earlier hops win.
          const jar = mergeCookieHeaders(cookiesFor?.(current.href) || '', cookieHeader());
          return {Range: 'bytes=0-4095', 'Accept-Encoding': 'identity', ...(jar ? {Cookie: jar} : {}), ...headers};
        })()
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new DownloadError(`The network timed out or could not reach ${provider}.`, {kind: 'transient'});
    }
    for (const raw of response.headers.getSetCookie?.() || []) {
      const m = /^([^=;\s]+)=([^;\r\n]*)/.exec(raw);
      if (m) cookies.set(m[1], m[2]);
    }
    const code = response.status;
    const type = response.headers.get('content-type') || '';
    if (code === 416 && response.headers.get('content-range')?.trim() === 'bytes */0') {
      await response.body?.cancel();
      return {total: 0, count: 0, prefix: sha256(Buffer.alloc(0)), tag: '', url: start, ranges: true, cookies: cookieHeader()};
    }
    if ([301, 302, 303, 307, 308].includes(code)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new DownloadError(`${provider} returned a redirect with no address.`, {kind: 'transient'});
      current = new URL(location, current);
      continue;
    }
    if (/^(text\/html|application\/xhtml\+xml)/i.test(type) && onHtml) {
      const text = await readText(response);
      const result = await onHtml(text, {url: current.href, status: code, cookies: cookieHeader()});
      if (result?.next) {
        current = new URL(result.next, current);
        start = current.href;
        continue;
      }
      throw new DownloadError(`${provider} returned a web page instead of the file.`, {kind: 'unusable', http: code});
    }
    if (![200, 206].includes(code)) {
      const wait = retryAfterSeconds(response.headers.get('retry-after'));
      await response.body?.cancel();
      if (code === 429) throw new DownloadError(`${provider} asked GOB to slow down (HTTP 429).`, {http: code, wait, kind: 'rate-limit'});
      if ([408, 500, 502, 503, 504].includes(code)) throw new DownloadError(`${provider} is busy (HTTP ${code}).`, {http: code, wait, kind: code === 503 ? 'rate-limit' : 'transient'});
      if (code === 404 || code === 410) throw new DownloadError(`${provider} could not find this file (HTTP ${code}). The link may have been removed.`, {http: code});
      if (code === 403) throw new DownloadError(`${provider} refused access to this file (HTTP 403). Check that anyone with the link can download it.`, {http: code, kind: provider === 'Google Drive' ? 'unusable' : 'permanent'});
      throw new DownloadError(`${provider} returned HTTP ${code} while checking the link.`, {http: code, wait, kind: code >= 500 ? 'transient' : 'permanent'});
    }
    if (response.headers.get('content-encoding') && response.headers.get('content-encoding') !== 'identity') {
      await response.body?.cancel();
      throw new DownloadError(`${provider} returned encoded bytes. The download could not be verified.`);
    }
    if (/^(text\/html|application\/xhtml\+xml)/i.test(type)) {
      await response.body?.cancel();
      throw new DownloadError(`${provider} returned a web page instead of the file. Check that the link is shared publicly.`, {kind: 'unusable'});
    }
    const zipResponse = /application\/(?:x-zip-compressed|zip)/i.test(type) ||
      /filename[^\r\n]*\.zip(?:[";\s]|$)/i.test(response.headers.get('content-disposition') || '');
    const range = response.headers.get('content-range')?.match(/^bytes 0-(\d+)\/(\d+)$/i);
    const total = code === 206 ? Number(range?.[2]) : Number(response.headers.get('content-length'));
    const sampleSize = code === 206 ? Number(range?.[1]) + 1 : Math.min(total || 4096, 4096);
    if (!response.body ||
        (code === 206 && (!Number.isSafeInteger(total) || !Number.isSafeInteger(sampleSize) || sampleSize < 1 || sampleSize > 4096 || sampleSize > total)) ||
        (code === 200 && (!Number.isSafeInteger(total) || total < 0))) {
      await response.body?.cancel();
      throw new DownloadError(`${provider} did not return a verifiable file.`, {kind: 'unusable'});
    }
    const reader = response.body.getReader();
    let count = 0;
    const chunks = [];
    try {
      while (count < sampleSize) {
        const {value, done} = await reader.read();
        if (done) break;
        const chunk = value.subarray(0, sampleSize - count);
        chunks.push(chunk);
        count += chunk.length;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new DownloadError(`The connection to ${provider} dropped while checking the file.`, {kind: 'transient'});
    } finally { await reader.cancel().catch(() => {}); }
    const prefix = Buffer.concat(chunks);
    if ((code === 206 && count !== sampleSize) || (count === 0 && total > 0)) {
      throw new DownloadError(`${provider} returned an incomplete file sample.`, {kind: 'transient'});
    }
    const tag = response.headers.get('etag') || '';
    const disposition = response.headers.get('content-disposition') || '';
    let filename = '';
    const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
    const plain = /filename\s*=\s*"([^"]+)"/i.exec(disposition) || /filename\s*=\s*([^;]+)/i.exec(disposition);
    try { filename = star ? decodeURIComponent(star[1].trim()) : plain ? plain[1].trim() : ''; } catch { filename = ''; }
    return {
      filename,
      total: total || 0, prefix: sha256(prefix), count, head: prefix.subarray(0, 16).toString('hex'),
      tag: /^"[^"]+"$/.test(tag) ? tag : '', url: start, ranges: code === 206, zipResponse, cookies: cookieHeader()
    };
  }
  throw new DownloadError('The share link redirected too many times.');
}

// Relaxed identity rule (plan 5.1): same size + same prefix hash means the
// same file. A changed ETag alone is only a warning.
export function compareSource(previous, next) {
  if (!previous) return {same: true, warning: ''};
  const same = previous.total === next.total && previous.count === next.count && previous.prefix === next.prefix;
  const warning = same && previous.tag && next.tag && previous.tag !== next.tag
    ? 'The server reported a new ETag, but size and first bytes match. Treating it as the same file.' : '';
  return {same, warning};
}

// What a plain (un-ranged) request returns. aria2 always opens a download
// with one request without a Range header; Google Drive answers that with its
// quota or warning page even when small ranges still work. Reads headers
// only (and the page text if it is HTML), then drops the connection.
export async function plainRequestCheck(url, {signal, request = fetch, allow = () => true, headers = {}, onHtml, timeoutMs = 25000} = {}) {
  const timeout = AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(timeoutMs)]);
  let current = new URL(url);
  for (let hop = 0; hop <= 12; hop++) {
    if (!allow(current)) throw new DownloadError('The share link redirected outside its verified download hosts.');
    let response;
    try { response = await request(current, {redirect: 'manual', signal: timeout, headers: {'Accept-Encoding': 'identity', ...headers}}); }
    catch (error) { if (signal?.aborted) throw error; throw new DownloadError('The network timed out or could not reach Google Drive.', {kind: 'transient'}); }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) return;
      current = new URL(location, current);
      continue;
    }
    if (/^(text\/html|application\/xhtml\+xml)/i.test(response.headers.get('content-type') || '')) {
      const text = await readText(response);
      await onHtml?.(text, {url: current.href, status: response.status});
      throw new DownloadError('Google Drive returned a web page instead of the file.', {kind: 'unusable'});
    }
    await response.body?.cancel().catch(() => {});
    return;
  }
}
