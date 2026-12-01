// Google Drive provider, no sign-in. Listing and metadata use Drive API v3
// with GOB's restricted API key (injected at build time). File bytes come
// from the public web download endpoint the browser uses
// (drive.usercontent.google.com), not from the API-key media route, which
// Google treats as automated traffic. See docs/GOB-2-BUILD-PLAN.md 5.2.
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {DownloadError} from './util.mjs';

export const API = 'https://www.googleapis.com/drive/v3';
export const USERCONTENT = 'https://drive.usercontent.google.com/download';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const MAX_ENTRIES = 100000;
const MAX_DEPTH = 128;

export class GoogleDriveError extends DownloadError {
  constructor(message, status = 0, retryAfter = 0, kind = 'permanent') {
    super(message, {http: status, wait: retryAfter, kind});
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function fail(message) { throw new GoogleDriveError(message); }

export function parseGoogleDriveLink(value) {
  let url;
  try { url = new URL(String(value).trim()); }
  catch { fail('Paste a valid Google Drive share link.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['drive.google.com', 'www.drive.google.com', 'docs.google.com'].includes(url.hostname)) {
    fail('Use an HTTPS Google Drive or Docs share link.');
  }

  const segments = url.pathname.split('/').filter(Boolean);
  let id = '';
  let folder = false;
  if (segments[0] === 'drive' && segments[1] === 'folders' && segments[2]) {
    id = segments[2]; folder = true;
  } else if (['file', 'document', 'spreadsheets', 'presentation'].includes(segments[0]) &&
      segments[1] === 'd' && segments[2]) {
    id = segments[2];
  } else if (['open', 'uc'].includes(segments[0])) {
    id = url.searchParams.get('id') || '';
  }
  if (!/^[A-Za-z0-9_-]{5,200}$/.test(id)) fail('The Google Drive link does not contain a supported file or folder ID.');

  const resourceKey = url.searchParams.get('resourcekey') || url.searchParams.get('resourceKey') || '';
  if (resourceKey && !/^[A-Za-z0-9_-]{1,256}$/.test(resourceKey)) fail('The Google Drive link has an invalid resource key.');
  url.hash = '';
  url.searchParams.sort();
  return {
    provider: 'google-drive', original: url.href, id, folder, resourceKey,
    identity: createHash('sha256').update(`drive:${id}:${resourceKey}`).digest('hex')
  };
}

export function isGoogleDriveLink(value) {
  try {
    const url = new URL(String(value).trim());
    return ['drive.google.com', 'www.drive.google.com', 'docs.google.com'].includes(url.hostname);
  } catch { return false; }
}

export function driveLocalComponent(name) {
  if (typeof name !== 'string' || !name.trim() || name === '.' || name === '..' ||
      /[\\/\x00-\x1f\x7f]/.test(name)) fail('Google Drive returned an unsafe filename.');
  let local = name.normalize('NFC').replace(/[<>:"|?*]/g, c => `~${c.codePointAt(0).toString(16).padStart(4, '0')}`);
  local = local.replace(/[. ]+$/, suffix => [...suffix].map(c => `~${c.codePointAt(0).toString(16).padStart(4, '0')}`).join(''));
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(local)) local = `~reserved-${local}`;
  if (Buffer.byteLength(local, 'utf8') > 100) {
    const suffix = createHash('sha256').update(name).digest('hex').slice(0, 16);
    local = [...local].slice(0, 40).join('') + '~' + suffix;
  }
  return local;
}

function assertBinary(file) {
  if (!file || !/^[A-Za-z0-9_-]{5,200}$/.test(file.id) ||
      typeof file.mimeType !== 'string' || file.mimeType.startsWith('application/vnd.google-apps.')) {
    fail('This Google Drive item is not a downloadable binary file.');
  }
}

// Primary route: the public download endpoint the browser uses.
export function driveUsercontentRequest(file, {base = USERCONTENT} = {}) {
  assertBinary(file);
  const url = new URL(base);
  url.searchParams.set('id', file.id);
  url.searchParams.set('export', 'download');
  url.searchParams.set('confirm', 't');
  if (file.resourceKey) url.searchParams.set('resourcekey', file.resourceKey);
  return {url: url.href, headers: {}, route: 'usercontent'};
}

// Fallback route (tried once per file): the old API-key media request.
export function driveApiMediaRequest(file, {apiKey, apiBase = API} = {}) {
  assertBinary(file);
  if (!apiKey) return null;
  const url = new URL(`${apiBase}/files/${encodeURIComponent(file.id)}`);
  url.searchParams.set('alt', 'media');
  url.searchParams.set('key', apiKey);
  url.searchParams.set('acknowledgeAbuse', 'true');
  const headers = {};
  if (file.resourceKey) headers['X-Goog-Drive-Resource-Keys'] = `${file.id}/${file.resourceKey}`;
  return {url: url.href, headers, route: 'api'};
}

export function allowedDriveRedirect(u) {
  return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
    (/(?:^|\.)(?:googleapis\.com|googleusercontent\.com)$/.test(u.hostname) ||
      ['drive.usercontent.google.com', 'drive.google.com', 'docs.google.com'].includes(u.hostname));
}

const decodeEntities = value => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Classify an HTML page Drive returned instead of file bytes. Returns
// {next} for the "can't scan for viruses" confirmation form, or throws a
// classified GoogleDriveError.
export function classifyDrivePage(text, pageUrl) {
  const plain = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  if (/automated queries|unusual traffic|sorry\/index|detected unusual/i.test(text)) {
    throw new GoogleDriveError('Google is rate-limiting downloads from this connection.', 403, 0, 'rate-limit');
  }
  if (/too many users have viewed or downloaded this file recently|download quota (?:for this file )?(?:has been|is) exceeded|quota exceeded/i.test(plain)) {
    throw new GoogleDriveError('Google says too many people downloaded this file recently (download quota). Retry later.', 403, 0, 'quota');
  }
  const form = /<form[^>]*id=["']download-form["'][^>]*>([\s\S]*?)<\/form>/i.exec(text) ||
    /<form[^>]*action=["'][^"']*\/(?:uc|download)[^"']*["'][^>]*>([\s\S]*?)<\/form>/i.exec(text);
  if (form) {
    const action = /action=["']([^"']+)["']/i.exec(form[0])?.[1];
    if (action) {
      const next = new URL(decodeEntities(action), pageUrl);
      for (const input of form[1].matchAll(/<input[^>]*>/gi)) {
        const tag = input[0];
        if (!/type=["']hidden["']/i.test(tag)) continue;
        const name = /name=["']([^"']+)["']/i.exec(tag)?.[1];
        const value = /value=["']([^"']*)["']/i.exec(tag)?.[1] ?? '';
        if (name) next.searchParams.set(decodeEntities(name), decodeEntities(value));
      }
      return {next: next.href};
    }
  }
  const confirm = /href=["']([^"']*(?:\/uc|\/download)\?[^"']*confirm=[^"']+)["']/i.exec(text);
  if (confirm) return {next: new URL(decodeEntities(confirm[1]), pageUrl).href};
  if (/accounts\.google\.com|ServiceLogin/i.test(text)) {
    throw new GoogleDriveError('This Google Drive file is not shared publicly. Set General access to “Anyone with the link”. GOB does not sign in to Google.', 403);
  }
  throw new GoogleDriveError('Google Drive returned a page GOB does not recognise instead of the file.', 0, 0, 'unusable');
}

// No-key listing fallback: read the item list Drive embeds in the public
// folder page. Used only when this build has no API key. It has no MD5s and
// Drive may lazy-load very large folders, so big listings are refused.
export function parseFolderPage(html) {
  const m = /_DRIVE_ivd'\]\s*=\s*'([^']*)'/.exec(html);
  if (!m) fail('Google Drive did not return a readable public folder page. Check that the folder is shared with “Anyone with the link”.');
  let data;
  try {
    data = JSON.parse(m[1].replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\\//g, '/').replace(/\\n/g, '\n'));
  } catch { fail('Google Drive changed its public folder page. GOB could not read the file list.'); }
  const items = Array.isArray(data?.[0]) ? data[0] : [];
  return items.map(item => ({
    id: item[0], name: item[2], mimeType: item[3],
    size: item[13] == null ? undefined : String(item[13]), resourceKey: '', capabilities: {canDownload: true}
  })).filter(item => typeof item.id === 'string' && typeof item.name === 'string' && typeof item.mimeType === 'string');
}

export function createPageClient({request = fetch, folderBase = 'https://drive.google.com/drive/folders/'} = {}) {
  const ua = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', 'Accept-Language': 'en'};
  const pages = new Map();
  async function page(id, signal) {
    if (pages.has(id)) return pages.get(id);
    let response;
    try { response = await request(`${folderBase}${encodeURIComponent(id)}`, {signal, headers: ua}); }
    catch (error) { if (signal?.aborted) throw error; throw new GoogleDriveError('Could not reach Google Drive.', 0, 0, 'transient'); }
    if (response.status === 429) throw new GoogleDriveError('Google Drive is limiting requests.', 429, 0, 'rate-limit');
    if (!response.ok) throw new GoogleDriveError(`Google Drive could not open this folder (HTTP ${response.status}). Check that it is shared publicly.`, response.status);
    const html = await response.text();
    const items = parseFolderPage(html);
    if (items.length >= 50) fail('This Google Drive folder is too large to list without GOB’s Drive key. Use an official GOB release build.');
    const title = (/<title>([^<]*)<\/title>/i.exec(html)?.[1] || '').replace(/\s*[–-]\s*Google Drive\s*$/i, '').trim();
    pages.set(id, items);
    titles.set(id, title);
    return items;
  }
  const titles = new Map();
  return {
    pageListing: true,
    async metadata(id, resourceKey = '', signal) {
      // Folder pages identify folders; a file's own size comes from the
      // download probe. Only folder roots are resolved here.
      await page(id, signal);
      return {id, name: titles.get(id) || 'Google Drive folder', mimeType: 'application/vnd.google-apps.folder', capabilities: {canDownload: true}};
    },
    async listPage(folderId, resourceKey, pageToken, signal) {
      return {files: await page(folderId, signal)};
    }
  };
}

function retrySeconds(response, attempt) {
  const value = response.headers.get('retry-after') || '';
  if (/^\d+$/.test(value)) return Math.max(1, Math.min(120, Number(value)));
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(1, Math.min(120, Math.ceil((date - Date.now()) / 1000)));
  return Math.min(60, 2 ** attempt * 2);
}

function safeResourceKeys(entries) {
  return entries.filter(x => x?.id && x?.resourceKey)
    .map(x => `${x.id}/${x.resourceKey}`).join(',');
}

export function createDriveClient({apiKey = '', apiBase = API, request = fetch, sleep = delay} = {}) {
  if (!apiKey) fail('Google Drive folder listing is not configured in this build.');
  const credentials = {apiKey};

  async function json(endpoint, {params = {}, resourceKeys = [], signal, fields = 'error'} = {}) {
    const query = new URLSearchParams(params);
    if (credentials.apiKey) query.set('key', credentials.apiKey);
    const headers = {Accept: 'application/json'};
    const keyHeader = safeResourceKeys(resourceKeys);
    if (keyHeader) headers['X-Goog-Drive-Resource-Keys'] = keyHeader;
    for (let attempt = 0; attempt < 4; attempt++) {
      signal?.throwIfAborted();
      let response;
      try {
        response = await request(`${apiBase}${endpoint}?${query}`, {signal, headers});
      } catch (error) {
        if (signal?.aborted) throw error;
        if (attempt === 3) throw new GoogleDriveError('Could not reach Google Drive. Check the connection and try again.', 0, 0, 'transient');
        await sleep(Math.min(60, 2 ** attempt * 2) * 1000, undefined, {signal});
        continue;
      }
      if (response.ok) {
        const type = response.headers.get('content-type') || '';
        if (!/application\/json/i.test(type)) {
          await response.body?.cancel();
          throw new GoogleDriveError('Google Drive returned an unexpected response. The download was not started.');
        }
        try { return await response.json(); }
        catch { throw new GoogleDriveError('Google Drive returned an incomplete metadata response.'); }
      }
      const status = response.status;
      let errorData = {};
      try { errorData = await response.json(); } catch { await response.body?.cancel().catch(() => {}); }
      const errorText = `${errorData?.error?.message||''} ${errorData?.error?.status||''} ${(errorData?.error?.errors||[]).map(x=>x?.reason||'').join(' ')}`;
      const quota = status === 429 || /rateLimitExceeded|userRateLimitExceeded|dailyLimitExceeded|quotaExceeded|too many requests/i.test(errorText);
      const retryable = [408, 429, 500, 502, 503, 504].includes(status) || quota;
      const wait = retrySeconds(response, attempt);
      if (retryable && attempt < 3) {
        await sleep(wait * 1000, undefined, {signal});
        continue;
      }
      if (quota) throw new GoogleDriveError('Google Drive is limiting listing requests. GOB will wait and try again.', status, wait, 'rate-limit');
      if (status === 401 || status === 403) {
        if (/API_KEY_[A-Z_]+|SERVICE_DISABLED|accessNotConfigured/i.test(errorText)) {
          throw new GoogleDriveError('GOB could not use its Google Drive API configuration. Check for a newer app build or contact the GOB developer.', status);
        }
        throw new GoogleDriveError('This Google Drive link needs public access. Set General access to “Anyone with the link” and allow viewers to download, then paste the link again. GOB does not sign in to Google.', status);
      }
      if (status === 404) throw new GoogleDriveError('Google Drive could not find this item or it is not available publicly. Confirm it exists and set General access to “Anyone with the link”; GOB does not sign in to Google.', status);
      if (status === 429) throw new GoogleDriveError('Google Drive is limiting requests. GOB will wait and try again.', status, wait, 'rate-limit');
      throw new GoogleDriveError(`Google Drive returned HTTP ${status}. The job and saved files were kept.`, status, retryable ? wait : 0, retryable ? 'transient' : 'permanent');
    }
    throw new GoogleDriveError('Google Drive could not complete the metadata request.');
  }

  async function metadata(id, resourceKey = '', signal) {
    const data = await json(`/files/${encodeURIComponent(id)}`, {
      params: {fields: 'id,name,mimeType,size,md5Checksum,resourceKey,capabilities(canDownload),shortcutDetails(targetId,targetMimeType,targetResourceKey)'},
      resourceKeys: [{id, resourceKey}], signal
    });
    if (data.id !== id || typeof data.name !== 'string' || !data.mimeType) {
      throw new GoogleDriveError('Google Drive returned incomplete file details.');
    }
    if (data.capabilities?.canDownload === false) throw new GoogleDriveError('The owner has disabled downloading for this Google Drive item.');
    return data;
  }

  async function listPage(folderId, resourceKey, pageToken, signal) {
    const params = {
      q: `'${folderId.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' in parents and trashed = false`,
      pageSize: '1000',
      orderBy: 'name',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
      fields: 'nextPageToken,files(id,name,mimeType,size,md5Checksum,resourceKey,capabilities(canDownload),shortcutDetails(targetId,targetMimeType,targetResourceKey))'
    };
    if (pageToken) params.pageToken = pageToken;
    const data = await json('/files', {params, resourceKeys: [{id: folderId, resourceKey}], signal});
    if (!Array.isArray(data.files)) throw new GoogleDriveError('Google Drive returned an incomplete folder page. GOB stopped before starting downloads.');
    if (data.nextPageToken !== undefined && (typeof data.nextPageToken !== 'string' || !data.nextPageToken)) {
      throw new GoogleDriveError('Google Drive returned an invalid next-page token.');
    }
    return data;
  }

  return {metadata, listPage};
}

function uniqueLocal(remotePath, seen) {
  let local = remotePath;
  const key = local.toLocaleLowerCase('en-US');
  if (seen.has(key)) {
    const suffix = createHash('sha256').update(remotePath).digest('hex').slice(0, 12);
    const slash = local.lastIndexOf('/');
    const parent = slash < 0 ? '' : local.slice(0, slash + 1);
    const base = slash < 0 ? local : local.slice(slash + 1);
    const dot = base.lastIndexOf('.');
    local = dot > 0 ? `${parent}${base.slice(0, dot)}~${suffix}${base.slice(dot)}` : `${parent}${base}~${suffix}`;
  }
  if (seen.has(local.toLocaleLowerCase('en-US'))) fail('Two Google Drive items map to the same local path.');
  seen.add(local.toLocaleLowerCase('en-US'));
  return local;
}

export async function discoverGoogleDriveFolder(link, {client, signal, onProgress = () => {}} = {}) {
  const root = typeof link === 'string' ? parseGoogleDriveLink(link) : link;
  if (!root?.folder) fail('Use a Google Drive folder link for a folder download.');
  if (!client?.metadata || !client?.listPage) fail('Google Drive access is not configured yet.');
  const rootMetadata = await client.metadata(root.id, root.resourceKey, signal);
  if (rootMetadata.mimeType !== FOLDER_MIME) fail('This Google Drive link points to a file, not a folder.');

  const files = [], directories = [], pending = [{id: root.id, key: root.resourceKey, remote: '', local: '', depth: 0}];
  const seenFolders = new Set([root.id]);
  const seenPaths = new Set();
  const pageTokens = new Set();
  for (let cursor = 0; cursor < pending.length; cursor++) {
    signal?.throwIfAborted();
    if (pending.length + files.length > MAX_ENTRIES) fail('This Google Drive folder exceeds GOB’s 100,000-item safety limit.');
    const folder = pending[cursor];
    let pageToken = '';
    const seenTokens = new Set();
    do {
      const page = await client.listPage(folder.id, folder.key, pageToken || undefined, signal);
      for (const listed of page.files) {
        if (!listed || typeof listed.id !== 'string' || !/^[A-Za-z0-9_-]{5,200}$/.test(listed.id) ||
            typeof listed.name !== 'string' || !listed.name || typeof listed.mimeType !== 'string') {
          fail('Google Drive returned an item with missing or invalid details.');
        }
        if (listed.capabilities?.canDownload === false) {
          files.push({id: listed.id, remote: listed.name, local: '', size: 0, mimeType: listed.mimeType,
            resourceKey: listed.resourceKey || '', state: 'Unavailable', reason: 'The owner disabled downloading.'});
          continue;
        }
        let item = listed;
        if (listed.mimeType === 'application/vnd.google-apps.shortcut') {
          const targetId = listed.shortcutDetails?.targetId;
          if (!targetId) fail('Google Drive returned a shortcut without its target.');
          item = await client.metadata(targetId, listed.shortcutDetails.targetResourceKey || '', signal);
          item = {...item, name: listed.name, id: targetId,
            resourceKey: listed.shortcutDetails.targetResourceKey || item.resourceKey || ''};
        }
        const component = driveLocalComponent(item.name);
        const remote = [folder.remote, item.name].filter(Boolean).join('/');
        const localPath = uniqueLocal([folder.local, component].filter(Boolean).join('/'), seenPaths);
        if (item.mimeType === FOLDER_MIME) {
          if (folder.depth + 1 > MAX_DEPTH) fail('This Google Drive folder exceeds GOB’s 128-level nesting limit.');
          if (seenFolders.has(item.id)) {
            files.push({id: item.id, remote, local: localPath, size: 0, mimeType: item.mimeType,
              resourceKey: item.resourceKey || '', state: 'Skipped', reason: 'A folder shortcut points to a folder already included.'});
            continue;
          }
          seenFolders.add(item.id);
          directories.push({remote, local: localPath, id: item.id});
          pending.push({id: item.id, key: item.resourceKey || '', remote, local: localPath, depth: folder.depth + 1});
          continue;
        }
        const isWorkspace = item.mimeType.startsWith('application/vnd.google-apps.');
        const size = isWorkspace ? 0 : Number(item.size);
        if (!isWorkspace && (!Number.isSafeInteger(size) || size < 0)) fail(`Google Drive omitted the size for “${item.name}”.`);
        files.push({id: item.id, remote, local: localPath, size, mimeType: item.mimeType,
          md5Checksum: item.md5Checksum || '', resourceKey: item.resourceKey || '',
          state: isWorkspace ? 'Needs export' : 'Queued', reason: isWorkspace ? 'Google Workspace document export must be selected.' : ''});
        if (files.length + pending.length > MAX_ENTRIES) fail('This Google Drive folder exceeds GOB’s 100,000-item safety limit.');
      }
      onProgress({files: files.length, folders: directories.length, message: `Found ${files.length} items in ${directories.length} subfolders…`});
      pageToken = page.nextPageToken || '';
      if (!pageToken) break;
      if (seenTokens.has(pageToken) || pageTokens.has(`${folder.id}:${pageToken}`)) fail('Google Drive repeated a folder page. The listing is incomplete.');
      seenTokens.add(pageToken); pageTokens.add(`${folder.id}:${pageToken}`);
      if (seenTokens.size > 10000) fail('Google Drive returned too many folder pages.');
    } while (true);
  }
  return {schema: 1, provider: 'google-drive', source: root.original, rootId: root.id,
    files, directories, listedAt: new Date().toISOString()};
}
