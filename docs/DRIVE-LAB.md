# Drive lab

## NEEDS SAM
1. **One Google sign-in (about 2 min).** Run this in PowerShell. It opens a lab copy of GOB with its own data folder, so your running "Free course" job is not touched:
   ```powershell
   cd C:\Claude\dropbox-downloaderpp; git switch drive-lab; $env:GOB_DATA_DIR='C:\GOB-drive-lab\data'; $env:GOB_EXPERIMENTAL_DRIVE='1'; npx.cmd electron .
   ```
   Then go to Settings > About > Google account > **Sign in** and use your own Google account. Tell me if Google says "This browser or app may not be secure".
   - If it does, use **Import cookies.txt** instead: export google.com cookies only, with a cookies.txt browser extension.
   - The sign-in is saved encrypted (safeStorage) in `C:\GOB-drive-lab\data` only. **Sign out** deletes it.
   - Firefox import isn't possible: Firefox is not installed on this PC.
2. **Disk space for the full-folder test.** Solved: the lab deletes each file once its MD5 passes, so about 70 GB at peak on C: (87 GB free). If you'd rather keep the files, a drive with 300 GB free is needed.
3. **The 50 GB/day lab cap versus the ~290 GB folder.** Your bar needs the whole folder in one try, but your lab rule caps real downloads at 50 GB a day. Until you say otherwise, I only test single files under 50 GB a day. Pick one:
   - A. allow up to 300 GB on 2 test days only;
   - B. spread one "try" over 6 days, which isn't one try;
   - C. keep the 50 GB cap and judge on single files.

## Real Drive download history (UTC): check before every real download
Run the guard first: `node lab/drive-guard.mjs check <fileId> <bytes>`. It prints UTC now, the last real download and today's total, and refuses under 24 h or over 50 GB/day. Use `record` to log the attempt. The ledger (`lab/drive-ledger.json`) stores only a hash of each id.
| File (test folder) | id (short) | Size | Last real download | Next allowed |
|---|---|---|---|---|
| Copy of C1224.MP4 | 1yL-…cQL | 2.24 GiB | 2 Dec 08:06 | 3 Dec 08:06 |
| C1461 | 1_wx…2bP | 5.0 GB | 1 Dec ~13:57 (latest of 11:39-13:57) | 2 Dec 13:57 |
| other copies (3-39 GB) | - | - | 1 Dec ≤13:57 | 2 Dec 13:57 |
| Real downloads today (2 Dec) | | | 2.24 GiB of 50 GB | |

## Bar to ship (Sam)
- The real folder completes end-to-end in **two separate tries on different days**.
- Every file passes Google's MD5.
- For a non-technical user, the flow is at most "click Sign in once".
- Then write up the result and **ask Sam** before turning the flag on by default.

## Rules
- Cookies are secrets. Store them only with Electron `safeStorage`, never write them to logs, and "Sign out" deletes them.
- Repeat tests use the local fixture server. Real Drive: **at most one download per file per 24 h, checked in UTC** (`date -u`; Git Bash shows Pakistan time labelled "PST"). See decisions 19 and 25.
- Respect Google's ~750 GB/day per-account limit (a ~290 GB folder fits in one day; two tries on different days).
- No OAuth app, no Google verification, no rclone.

## Research (2 Dec 2026)

### What "quota exceeded" is
- Anonymous downloads of a popular public file hit a per-file limit ("Too many users have viewed or downloaded this file recently"). The page says to try again in 24 h. We saw it on most files in the test folder after 1-2 downloads each (TEST-REPORT 3).
- On 1 Dec Google still served small byte ranges for quota-locked files, while refusing whole-file requests. GOB treats that as Quota and does **not** get around the quota with small ranges.

### Signed-in cookies (gdown)
- gdown 6.2.0 (PR #494, merged 4 Sep 2026) added `--cookies-from-browser` and `--cookies FILE`. The README says Google throttles downloads "but lets a signed-in account through". The PR verified this on one file: a throttled file failed without cookies and downloaded with a signed-in browser's cookies. That is a single test. <https://github.com/wkentaro/gdown>, <https://github.com/wkentaro/gdown/pull/494>
- The maintainer is careful: cookies "do not remove Google's quotas"; if the file is blocked in the signed-in browser too, they may not help. Issue #330 has mixed reports: one user succeeded after refreshing cookies, another kept failing. <https://github.com/wkentaro/gdown/issues/330>
- Browsers: on Windows, Chrome 127+ uses **App-Bound Encryption**, so no tool can read its cookies without admin rights. gdown points users to Firefox. On macOS, Chromium-family browsers need the keychain password once. Firefox needs nothing (plain SQLite, `cookies.sqlite`). Fallback: a Netscape `cookies.txt` exported with a browser extension.
- gdown stores cookies in `~/.cache/gdown/cookies.txt` (mode 0600) and says to treat the file like a password.

### Sign-in inside Electron
- Since 2019-2020 Google blocks sign-in from embedded browser frameworks (CEF, Electron) with "This browser or app may not be secure". <https://developers.googleblog.com/2020/08/guidance-for-our-effort-to-block-less-secure-browser-and-apps.html>, <https://groups.google.com/a/chromium.org/g/embedder-dev/c/STyM5ZNTHMM>, <https://support.google.com/accounts/answer/7675428>
- Counter-report (Obsidian forum): sign-in worked in a clean Electron webview with its own session partition, and failed only when the app changed the User-Agent or stripped client hints. <https://forum.obsidian.md/t/cant-sign-in-to-google-in-web-viewer-401-malformed/117394>. **Must be tested** (prototype 1a).
- Google's supported route is OAuth in the system browser. Sam ruled out OAuth apps (verification), so the fallbacks are 1b (cookies.txt) and 1c (Firefox cookies).

### "Make a copy" into your own Drive
- Widely recommended: save a copy to My Drive, then download the copy; the quota is on the original file. Sources are mostly blog posts and vendors, not Google. <https://helpdeskgeek.com/how-to-fix-google-drive-download-quota-is-exceeded-error/>, <https://fast.io/resources/google-drive-download-quota-exceeded/>
- rclone forum (2019): automating "make a copy" / "Add to my Drive" "usually works" but sometimes stalls. Community claims put server-side copies at about 100 GB/day and normal downloads at 750 GB/day; they say these limits "are not documented and can change". Moderators decline to advise quota workarounds. <https://forum.rclone.org/t/how-do-i-automate-the-gdrive-web-clients-make-a-copy-and-rename-workflow-used-to-circumvent-download-quota-limits/10214>, <https://forum.rclone.org/t/rclone-drive-server-side-across-configs-flag-doesnt-work-anymore-between-team-drives/11343>, <https://forum.rclone.org/t/how-to-migrate-400tb-from-google-drive-downloadquotaexceeded/33698>
- `--drive-server-side-across-configs` does **not** bypass the quota (several rclone forum threads).
- Copies count against the user's own storage (15 GB free). For files up to ~25 GB, copy one at a time, download, delete, and empty that item from the trash.

### "Add shortcut to My Drive"
- Blog posts (2024-2026) disagree. Some say adding a shortcut to a folder and downloading that folder as a ZIP gets around the quota (ZIPs are capped at ~2 GB). One 2026 post says Google's ZIP builder no longer resolves shortcuts to quota-locked files. Not usable for 5-26 GB camera files in any case. **Test once** (prototype 3). <https://allthings.how/how-to-fix-google-drive-download-quota-is-exceed-error/>, <https://saveindrive.com/blog/how-to-fix-google-drive-download-quota-exceeded-in-2026>

### gdrive-proxy (aliemjay)
- A local proxy that re-parses Drive pages for fresh download URLs (they expire within about 10 min) and uses a browser `cookies.txt`. Without cookies it fails with "Quota exceeded" / "too many downloads". Last pushed March 2020; a fork was archived Feb 2026. The idea is still useful: refresh the signed URL per attempt and send cookies with every request. <https://github.com/aliemjay/gdrive-proxy>

### JDownloader
- Has a Google Drive plugin with "account cookie login" (cookies exported from the browser). A 2021 forum report shows cookie-login accounts still failing with "plugin outdated". JDownloader's own message for quota is "try later or add Google account". <https://forums.anandtech.com/threads/strange-blocking-with-jdownloader-and-google-drive.2600794/post-40700173>, <https://itch.io/post/11348509>
- Source read 2 Dec (mirror `github.com/mirror/jdownloader`, `src/jd/plugins/hoster/GoogleDrive.java`; first 40k chars verbatim, rest summarised):
  - Login is **cookie-only** (`FEATURE.COOKIE_LOGIN_ONLY`). It checks the `OSID` cookie for the login.
  - It keeps **two separate quota timers per file**, one anonymous and one for the account, each for 10 min. So JDownloader also treats "signed-in" as a different quota bucket from anonymous.
  - Signed in, it downloads through the **website**, not the API: `drive.google.com/u/0/uc?id=…&export=download`. It sends the account cookies and follows the virus-scan form (`downloadForm` / `download-form`).
  - Link checks POST `drive.google.com/uc?id=…&authuser=0&export=download` with `X-Drive-First-Party: DriveViewer`. Signed-in web calls add `Authorization: SAPISIDHASH …`, `X-Goog-Authuser: 0` and `X-Origin`.
  - How it spots each error:
    - quota: "Too many users have viewed or downloaded this file recently", `uc-error-caption`, or API reason `downloadQuotaExceeded`;
    - IP block: 403 with "your computer or network may be sending automated queries".
  - It has **no "make a copy" code**.

### gdown source (2 Dec)
- `download.py`: the first request is `drive.google.com/uc?id=…`.
  - It parses the confirm page in this order: a `/uc?export=download…` link, then the `#download-form` (it merges **every** hidden input, so uuid/confirm/at come from the form), then a `"downloadUrl"` in JSON, then the `uc-error-subcaption` error.
  - Fallback: `drive.google.com/open?id=…`.
  - Cookies are just a requests session jar (`~/.cache/gdown/cookies.txt`, 0600) with a fixed Chrome UA. There is no special signed-in endpoint: the gain comes only from sending the account cookies.
  - It never retries on quota.
- **So the whole "signed-in" trick is: same URLs, plus the user's google.com cookies.** That is what prototype 1 does.

### rclone drive backend (2 Dec)
- `downloadQuotaExceeded` is **not** worked around; it is only an optional stop (`--drive-stop-on-download-limit`).
- It sends resource keys as the `X-Goog-Drive-Resource-Keys: id/key` header, which GOB already does.
- `--drive-acknowledge-abuse` adds `acknowledgeAbuse=true` for "cannotDownloadAbusiveFile".
- The docs call download limits undocumented ("10 TiB a day", "750 GiB upload a day"). Server-side copies have their own rate limit, and the advice on "User rate limit exceeded" is to wait 24 h.
- rclone's shared client_id is being retired during 2026.

### yt-dlp cookie reading (2 Dec, `yt_dlp/cookies.py`)
- Firefox profiles live in:
  - Windows: `%APPDATA%\Mozilla\Firefox\Profiles`, plus the Microsoft Store path `%LOCALAPPDATA%\Packages\Mozilla.Firefox_n80bbvh6b1yt2\LocalCache\Roaming\Mozilla\Firefox\Profiles`;
  - macOS: `~/Library/Application Support/Firefox/Profiles`.
- It picks the newest `cookies.sqlite`. It reads `moz_cookies(host,name,value,path,expiry,isSecure)` and checks schema ≤ 17; from schema 16, expiry is in ms.
- It **copies the DB first** because Firefox locks it. It copies only the main file, not `-wal`, so very recent cookies can be missing. GOB should copy `-wal` too.
- Chrome on Windows: **no v20 (App-Bound) support**. It falls back to DPAPI and fails (yt-dlp issue 10927). This confirms: don't plan on reading Chrome/Edge cookies on Windows.

## Plan (in this order)
1. **"Use my Google login" via session cookies**
   - a) Electron sign-in window (own `session.fromPartition('persist:gob-google')`, default Chrome UA, no header changes) → reuse its cookies for `drive.usercontent.google.com` with aria2 (`--header "Cookie: …"` per request, never on the command line or in logs; pass via RPC options). Record whether Google blocks the sign-in.
   - b) If blocked: import a `cookies.txt` (google.com cookies only).
   - c) Read Firefox `cookies.sqlite` directly (copy the file first; it is locked while Firefox runs). Chrome/Edge on Windows: not practical (App-Bound Encryption).
   - Test: a file that shows the quota page anonymously → does it download with the signed-in cookies?
2. **Automatic "make a copy"** with the signed-in session (Drive web endpoints the browser uses, no OAuth app): copy → download the copy → delete it → clear it from the trash. One file at a time; check free storage first.
3. **"Add shortcut to My Drive"**: check once whether a tool can download through it.

## Log
- 2 Dec 2026: research above. Drive hidden in 2.0 (decision 28). The real test folder's files were last downloaded on 1-2 Dec (C1224: 2 Dec 08:06 UTC, so no real download of it before 3 Dec 08:06 UTC).
- 2 Dec 2026 10:11 UTC: research batch 2 (source code of JDownloader, gdown, rclone and yt-dlp). See above. Key point: the signed-in tools use **the same download URLs plus the user's google.com cookies**. JDownloader tracks anonymous and account quota separately.
- 2 Dec 2026 ~10:15 UTC, **prototype 1 (engine + app), fixture-tested**:
  - `engine/gcookies.mjs`: per-URL cookie matching (host, path, secure, expiry; Google domains only), cookies.txt and Firefox row parsing.
  - The engine takes `driveCookies(url)`, used only for the usercontent route. The probe, the plain-request check and aria2 (RPC header, no session or log file) all send it.
  - `main/google-session.mjs` and its IPC (`google:status/signIn/signOut/importCookies`):
    - the sign-in window uses an **in-memory** partition (`gob-google-signin`, no `persist:`), with Google pages only and new windows denied;
    - once drive.google.com loads with SID/OSID cookies, the cookies are saved **only** as a safeStorage blob (`google-session.bin`) and the partition is cleared;
    - Sign out deletes the blob and clears the partition.
  - Settings > About > "Google account" row: Sign in / Import cookies.txt / Sign out. Only shown while Drive is on, and the cookies are only used while Drive is on.
  - Fixture mode `signedin` (quota page unless the request carries the cookie). Tests:
    - signed out gives Quota;
    - signed in completes with MD5, and **every** request (probe and aria2) carried the cookie;
    - the cookie is never in the log or in any file in the data folder;
    - the store keeps only an encrypted blob, survives a restart, and Sign out deletes it;
    - it refuses to store without safeStorage or without a signed-in cookie.
  - Real check (no credentials typed): Google's sign-in page loads in the in-memory Electron window with the default UA (`…Chrome/x Electron/45.3.2…`) at `accounts.google.com/v3/signin/identifier`, with no "not secure" message at the email step. The password step needs Sam (NEEDS SAM).
- 2 Dec 2026 ~10:18 UTC, **cookie freshness (queue item 2)**:
  - Research: Google sets a new `__Secure-1PSIDTS` about every 600 s (via `RotateCookies`). One report says a frozen value still worked for 32+ h. SID and `__Secure-1PSID` last a long time. This is unofficial: <https://github-users.yhajoa.workers.dev/teng-lin/notebooklm-py/blob/main/docs/auth-cookie-lifecycle.md>
  - Built `google.refresh()`. While a Drive job runs, at most every 30 min:
    - put the saved cookies into the in-memory session;
    - load drive.google.com once in a hidden window;
    - if it is still signed in, save the rotated set (safeStorage);
    - clear the session.
  - Quota while signed in now says "Google refused this file even with your Google login … sign in again", and the log records `Google sign-in used: yes/no` (never the cookie). Test added.
  - Other sources (fast.io, helpdeskgeek) say the limit is per file and cookies "may not" clear it. Only the real test will tell.
- 2 Dec 2026 ~10:19 UTC, **"make a copy" research (idea 2)**:
  - JDownloader's signed-in web calls use `clients6.google.com/drive/v2internal/files/<id>` with `Authorization: SAPISIDHASH …`, `X-Goog-Authuser: 0` and `X-Origin: https://drive.google.com`. It scrapes a web key from the Drive page.
  - There is **no copy/delete/emptyTrash call** in any source I read. The copy request shape (`POST …/v2internal/files/<id>/copy`) is a guess for now and needs reading the Drive web client's own traffic with Sam's sign-in.
  - Parked until prototype 1's real test says whether it's needed.
- 2 Dec 2026 ~10:19 UTC: full suite **59/59 pass**, plus the 3 Drive lab engine tests and the cookie and session tests.
- 2 Dec 2026 ~10:25 UTC, **real-run tooling**:
  - `lab/drive-guard.mjs`: enforces 24 h per file and 50 GB per day in UTC, with a ledger of hashed ids. `record` writes a one-attempt token that lasts 10 min.
  - `app/main/lab-runner.mjs` (dev builds only, `GOB_LAB_RUN` + `GOB_DATA_DIR`) runs one real **single-file** Drive download with the lab folder's Google session:
    - it refuses without a matching fresh token, and refuses folders;
    - it stops at the first Quota or Cooling, so there are no automatic retries against Google;
    - on success it deletes the verified file with `fs.rm` and removes the job, so it can never resume;
    - the result JSON holds no link and no cookie.
  - Fixture tests pass.
  - **Found:** a folder job re-queues any finished file that has gone missing when it resumes. So "delete each file after MD5" during a folder run could cause a second real download. The full-folder test must either keep the files (needs ~290 GB) or get a lab-only "verified and removed" marker first (to build next).
- 2 Dec 2026 ~10:30 UTC, **"verified and removed" marker**:
  - New engine option `labDeleteVerified`. It is set only for dev builds with `GOB_DATA_DIR` and `GOB_LAB_DELETE_VERIFIED=1`.
  - After a folder file's Google MD5 matches, the file is deleted and the child is marked `labRemoved`. Resume and Retry skip it.
  - Fixture test: 3 files, 1 hits quota, then Retry. The deleted files were **not** requested again, and the folder completes.
  - The full folder then needs only ~70 GB peak on C:, which removes NEEDS SAM item 2 (unless Sam wants to keep the files).
- 2 Dec 2026 ~10:33 UTC, **evidence from TEST-REPORT 3**:
  - `Copy of C1224.MP4` (a "Copy of" file, presumably made by Sam) downloaded fine anonymously on 1 Dec (this PC) and 2 Dec (CI runner, different IP).
  - On 1 Dec, 5 of 6 original files in the folder showed Quota.
  - This is a first, weak hint that **a fresh copy has its own fresh quota** (idea 2). Not proof: it may simply be less popular.
- **Real-test protocol, once Sam has signed in** (each step checked with `drive-guard` first):
  1. Pick the smallest original file that is currently quota-locked (eligible after 2 Dec 13:57 UTC). Run it with the lab runner, signed in.
     - It **completes with MD5** → signed-in cookies beat the per-file quota for that file (evidence for idea 1).
     - It shows **Quota "even with your Google login"** → idea 1 fails for quota-locked files, and idea 2 goes up the queue.
  2. Next day: a different locked file, to repeat the result.
  3. Then the folder run (needs NEEDS SAM item 3).
- 2 Dec 2026 ~10:36 UTC, **prototype 2 skeleton ("make a copy")**:
  - `engine/gcopy.mjs`: `copy(file)` sends a POST to `…/v2internal/files/<id>/copy` (title "GOB lab temp - …", resource key header) and returns the new id. `remove(id)` does a **permanent DELETE, only for ids it created**, so the copy never sits in the Trash.
  - `gcookies.sapisidHash()` builds the `SAPISIDHASH <ts>_<sha1>` header.
  - It handles "Drive full" (`storageQuotaExceeded`) and copy rate limits.
  - Fake-server tests pass. **Not wired into the engine yet**: the real endpoint, key and body shape must first be confirmed from the Drive web client's own request in Sam's signed-in session.

## Ranked queue (2 Dec, 10:20 UTC)
1. **Signed-in cookies, real test**: blocked on Sam's sign-in (NEEDS SAM). Then one quota-locked file, small first, within the 24 h rule.
2. **Cookie freshness**: built (`refresh()`, every 30 min while Drive jobs run). It needs a real signed-in session to verify.
3. **Automatic "make a copy"**: skeleton built and fake-tested. Needs one real signed-in observation of the web client's copy request, then wiring as a fallback when Quota shows while signed in. Weak evidence it helps: copies got their own quota (C1224).
4. **Smarter anonymous behaviour**: better pacing and error detection. Can't beat the per-file quota, so it is a fallback only.
5. **Firefox import (1c)**: parked. No Firefox on Sam's PC.
6. **Shortcut + ZIP**: parked (2 GB ZIP cap; reports say it no longer works).

## Current best approach
Signed-in cookies (prototype 1), sent with every Drive request including aria2's. Fixture tests pass. A real test needs Sam's sign-in.

## Next
- Folder real-run: extend the runner to list the folder first and run `drive-guard check` for **every** file (and the 50 GB/day sum) before starting. A full 290 GB run breaks the 50 GB/day lab cap, so it needs Sam's OK for that one run (NEEDS SAM item 3).
- Prototype 2 design, so it is ready if 1 fails: "make a copy" with the signed-in session (Drive web `files.copy` through `clients6.google.com/drive/v2internal` with SAPISIDHASH, as JDownloader's web API calls do). Research the exact request first.
- When Sam has signed in: one real download of the smallest quota-locked test file. Check `date -u` against the last-download table first.
