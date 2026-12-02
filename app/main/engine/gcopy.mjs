// Drive lab, idea 2 (prototype, experimentalDrive only): "Make a copy" of a
// quota-locked public file into the signed-in user's OWN Drive, download the
// copy, then permanently delete the copy. One file at a time. Only copies the
// lab itself made are ever deleted (we only delete ids this module created).
//
// The exact web endpoint still has to be confirmed from the Drive web client's
// own traffic with a real signed-in session (DRIVE-LAB.md). It is injectable.
import {DownloadError} from './util.mjs';

export const WEB_API = 'https://clients6.google.com/drive/v2internal';

export function createCopier({request = fetch, base = WEB_API, key = '', auth}) {
  // auth() -> {authorization, cookie} for https://drive.google.com, never logged.
  const created = new Set();
  const headers = () => {
    const a = auth();
    if (!a?.authorization || !a?.cookie) throw new DownloadError('Sign in to Google first.', {kind: 'permanent'});
    return {Authorization: a.authorization, Cookie: a.cookie, 'X-Goog-Authuser': '0', 'X-Origin': 'https://drive.google.com', 'Content-Type': 'application/json'};
  };
  const q = params => { const u = new URLSearchParams(params); if (key) u.set('key', key); return u.toString(); };
  return {
    async copy(file, signal) {
      const extra = file.resourceKey ? {'X-Goog-Drive-Resource-Keys': `${file.id}/${file.resourceKey}`} : {};
      const res = await request(`${base}/files/${encodeURIComponent(file.id)}/copy?${q({supportsAllDrives: 'true', fields: 'id,md5Checksum,fileSize'})}`,
        {method: 'POST', signal, headers: {...headers(), ...extra}, body: JSON.stringify({title: `GOB lab temp - ${file.name || file.id}`})});
      const text = await res.text();
      let data = {};
      try { data = JSON.parse(text); } catch {}
      if (!res.ok || !data.id) {
        const reason = data?.error?.errors?.[0]?.reason || '';
        if (/storageQuotaExceeded/i.test(reason)) throw new DownloadError('Your Google Drive is full, so GOB could not make a temporary copy.', {kind: 'permanent'});
        if (res.status === 429 || /rateLimit|userRateLimitExceeded/i.test(reason)) throw new DownloadError('Google is limiting copies right now.', {kind: 'rate-limit', http: res.status});
        throw new DownloadError(`Google refused the temporary copy (HTTP ${res.status}${reason ? `, ${reason}` : ''}).`, {kind: 'unusable', http: res.status});
      }
      created.add(data.id);
      return {id: data.id, md5Checksum: data.md5Checksum || '', size: Number(data.fileSize || 0)};
    },
    // Permanent delete (skips the Trash), only for copies made here.
    async remove(id, signal) {
      if (!created.has(id)) throw new Error('Refusing to delete a file GOB did not create.');
      const res = await request(`${base}/files/${encodeURIComponent(id)}?${q({supportsAllDrives: 'true'})}`, {method: 'DELETE', signal, headers: headers()});
      if (!res.ok && res.status !== 404) throw new DownloadError(`Could not delete the temporary copy (HTTP ${res.status}).`, {kind: 'transient'});
      created.delete(id);
    },
    pending: () => [...created]
  };
}
