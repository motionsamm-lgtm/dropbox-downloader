// Drive lab (experimentalDrive only): "Use my Google login".
// The user's own Google cookies, kept ONLY as an Electron safeStorage blob
// (google-session.bin). Never logged, never written in plain text. The sign-in
// window uses an in-memory partition (no "persist:"), so Chromium never writes
// these cookies to disk either. Sign out deletes the blob and clears memory.
import * as fs from 'node:fs/promises';
import {cookieHeaderFor, isSignedIn, normalizeCookies, parseCookiesTxt} from './engine/gcookies.mjs';

export const SIGNIN_URL = 'https://accounts.google.com/ServiceLogin?continue=' + encodeURIComponent('https://drive.google.com/drive/my-drive');
const GOOGLE_PAGE = /^https:\/\/(?:[a-z0-9-]+\.)*google\.com(?:\/|$)/i;

export function createGoogleSession({file, safeStorage, now = Date.now, session = null, BrowserWindow = null, partition = 'gob-google-signin'}) {
  let cookies = [];
  let source = '';     // 'window' | 'cookies.txt' | 'firefox'

  const status = () => ({signedIn: isSignedIn(cookies, now()), source: isSignedIn(cookies, now()) ? source : '', count: cookies.length});

  async function save(list, from) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot store the Google sign-in safely, so GOB did not keep it.');
    const clean = normalizeCookies(list);
    if (!isSignedIn(clean, now())) throw new Error('No signed-in Google account was found in those cookies.');
    const blob = safeStorage.encryptString(JSON.stringify({v: 1, source: from, cookies: clean}));
    await fs.writeFile(`${file}.tmp`, blob, {mode: 0o600});
    await fs.rename(`${file}.tmp`, file);
    cookies = clean;
    source = from;
    return status();
  }

  return {
    status,
    cookiesFor: url => { try { return cookieHeaderFor(cookies, url, now()); } catch { return ''; } },

    async load() {
      try {
        const data = JSON.parse(safeStorage.decryptString(await fs.readFile(file)));
        cookies = normalizeCookies(Array.isArray(data.cookies) ? data.cookies.map(c => ({...c, expirationDate: c.expires || undefined})) : []);
        source = String(data.source || '');
      } catch { cookies = []; source = ''; }
      return status();
    },

    importCookiesTxt: text => save(parseCookiesTxt(text), 'cookies.txt'),
    importCookies: (list, from) => save(list, from),

    async signOut() {
      cookies = [];
      source = '';
      await fs.rm(file, {force: true});
      await fs.rm(`${file}.tmp`, {force: true});
      if (session) await session.fromPartition(partition).clearStorageData().catch(() => {});
      return status();
    },

    // Google rotates __Secure-1PSIDTS about every 10 min. While Drive jobs
    // run, main calls this at most every 30 min: put the saved cookies into the
    // in-memory session, open drive.google.com hidden (Google's own page
    // rotates them), save what comes back, clear the session. One page load,
    // the user's own account only.
    async refresh({timeoutMs = 30000} = {}) {
      if (!BrowserWindow || !session || !isSignedIn(cookies, now())) return status();
      const ses = session.fromPartition(partition);
      const w = new BrowserWindow({show: false, webPreferences: {session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true}});
      try {
        for (const c of cookies) {
          await ses.cookies.set({url: `https://${c.domain}${c.path}`, name: c.name, value: c.value, path: c.path, secure: c.secure,
            httpOnly: true, ...(c.hostOnly ? {} : {domain: `.${c.domain}`}), ...(c.expires ? {expirationDate: c.expires} : {})}).catch(() => {});
        }
        w.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
        await Promise.race([w.loadURL('https://drive.google.com/drive/my-drive'), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), timeoutMs))]);
        await new Promise(r => setTimeout(r, 5000));
        const fresh = normalizeCookies(await ses.cookies.get({}));
        // Landing on drive.google.com still signed in = keep the rotated set.
        if (/^https:\/\/drive\.google\.com\//.test(w.webContents.getURL()) && isSignedIn(fresh, now())) await save(fresh, source || 'window');
        return {...status(), refreshed: true, stillSignedIn: /^https:\/\/drive\.google\.com\//.test(w.webContents.getURL())};
      } catch { return {...status(), refreshed: false}; }
      finally { if (!w.isDestroyed()) w.destroy(); await ses.clearStorageData().catch(() => {}); }
    },

    // Opens Google's own sign-in page in a plain window. Resolves when a
    // signed-in session appears (then saves it) or the window is closed.
    signIn(parent) {
      if (!BrowserWindow || !session) throw new Error('Sign-in window is not available.');
      const ses = session.fromPartition(partition);   // in-memory: no "persist:"
      return new Promise((resolve, reject) => {
        const w = new BrowserWindow({
          parent, width: 480, height: 680, title: 'Sign in to Google', autoHideMenuBar: true,
          webPreferences: {session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true}
        });
        let finished = false;
        const done = (fn, value) => { if (finished) return; finished = true; fn(value); if (!w.isDestroyed()) w.close(); };
        // Google's pages only; anything else opens nowhere.
        w.webContents.setWindowOpenHandler(({url}) => { if (GOOGLE_PAGE.test(url)) w.loadURL(url); return {action: 'deny'}; });
        w.webContents.on('will-navigate', (event, url) => { if (!GOOGLE_PAGE.test(url)) event.preventDefault(); });
        const check = async () => {
          const url = w.webContents.getURL();
          if (!/^https:\/\/drive\.google\.com\//.test(url)) return;
          const list = normalizeCookies(await ses.cookies.get({}));
          if (!isSignedIn(list, now())) return;
          try { const s = await save(list, 'window'); await ses.clearStorageData(); done(resolve, s); }
          catch (error) { done(reject, error); }
        };
        w.webContents.on('did-navigate', check);
        w.webContents.on('did-navigate-in-page', check);
        w.on('closed', () => { if (!finished) { finished = true; ses.clearStorageData().catch(() => {}); resolve(status()); } });
        w.loadURL(SIGNIN_URL).catch(error => done(reject, error));
      });
    }
  };
}
