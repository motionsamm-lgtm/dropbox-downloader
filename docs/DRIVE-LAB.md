# Drive lab

Goal (Sam, 2 Dec 2026): a public Google Drive folder of 28 files / ~290 GB downloads completely, with at most a one-time sign-in and no manual retries.

Branch: `drive-lab`. Nothing here ships until it passes the bar below. In GOB 2.0, Drive is hidden behind `experimentalDrive` (Settings > About, click the version 7 times, or `GOB_EXPERIMENTAL_DRIVE=1`).

**To continue in a new session:** say "Continue the Drive lab", read this file, and pick up from "Next" at the bottom.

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
- Still to read: the plugin source (`GoogleDrive.java` in the JDownloader SVN) for how it builds the signed-in request.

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

## Next
- Create the `drive-lab` branch, read JDownloader's `GoogleDrive.java`, build prototype 1a behind the experimental flag, and add fixture modes for "quota anonymous / OK with cookie".
