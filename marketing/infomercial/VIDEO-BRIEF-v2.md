# GOB — direct-to-viewer explainer: video brief v2

Replaces VIDEO-BRIEF.md (the 80s infomercial with Dave is dropped: no character animation). Approved by Sam on 4 Dec 2026.

## Format

- 16:9, 1920×1080, about 40 seconds, one cut.
- Voice: one friendly, natural editor-to-editor voice (ElevenLabs), talking straight to the viewer.
- **VO only. No music, no sound effects.**
- Motion: Sam's SaaS explainer skill throughout: kinetic typography, eased camera moves, smooth zooms on the exact UI element, masked transitions. No 2D character animation.
- Look: clean and modern for the problem half; GOB's own retro style (Retro Pink #FF8AD8, teal #5BBFBA, lavender #D9B8FF, cream #FFF8F2, ink #1E1A1D, Bricolage Grotesque / Silkscreen / DM Sans, light grain) from "Meet GOB" onwards.

## Script

| # | Voice (exact) | Picture |
| --- | --- | --- |
| 1 | "Your 50 GB Dropbox download just failed… at 99%?" | SaaS kinetic text, centred. A Dropbox web UI panel sits to the left of the text, with the "download failed" message above it. |
| 2 | "And when you hit resume… it starts again from zero." | Same page, same framing. The cursor clicks the actual Retry/Resume button; the progress drops back to 0. |
| 3 | "So you tried IDM and FDM… but it's not solving it for you." | Kinetic text: "So you tried [IDM logo] and [FDM logo]…", the logos slot into the sentence as words. |
| 4 | "Stuck at 99%. Gooning at five megabytes a second." | Kinetic text, a 99% bar and a 5 MB/s readout. |
| 5 | "Or you download 47 files one by one… and babysit every single one." | Dropbox web UI: the cursor clicks Download on files one after another; each starts downloading. Nothing more. |
| 6 | "Meet GOB." | Retro lines background, GOB logo and the name. |
| 7 | "A free downloader built for Dropbox links." | GOB interface (real UI, demo mode): the Dropbox folder link gets pasted in. |
| 8 | "Paste one link. The whole folder downloads together, in its real folders." | Same take: Start, the job processes, files download together. |
| 9 | "Turn on Brutal speed, and it pushes your connection to the max." | **No cut** from shot 8: a smooth zoom onto the Brutal toggle as it flips on, speed climbs to 10 MB/s. |
| 10 | "Wi-Fi drops? Load shedding? Power outage?" | "Wi-Fi drops?" with a Windows-style and a Mac-style no-internet icon; "Load shedding? Power outage?" with Pakistan, India and Bangladesh flag emojis. |
| 11 | "It picks up right where it stopped." | GOB demo: job paused (progress saved), Resume is clicked, it carries on. |
| 12 | "Every file finishes, and gets checked before it's saved." | GOB shows the job complete/VERIFIED, then move to File Explorer showing the downloaded folder with all its files. |
| 13 | "Free for Windows and Mac." | Kinetic text. |
| 14 | "Link's in the bio. Go grab your bytes." | Kinetic text, GOB icon. |

## Assets

- **Dropbox UI (shots 1, 2, 5):** an HTML page Sam provides himself (path given in the prompt). Load it in Chromium, add the needed states on top (failed message, Retry/Resume click, progress to 0, one-by-one downloads, cursor). Do not build a Dropbox replica from scratch. If Sam's file is missing, use `marketing/infomercial/download-disasters.html` (scenes link, failed, zero, onebyone) instead.
- **IDM and FDM logos:** image files Sam provides locally (path in the prompt). Do not commit them to the repo.
- **GOB UI (shots 7–9, 11, 12):** real GOB 2.0 UI in demo mode, branch `gob-demo-mode`: `cd app; npm run demo`, `http://127.0.0.1:4321/?demo=<scene>&speed=10` (paste, start, brutal, offline, verified). Shots 7–9 must read as one continuous take.
- **GOB logo:** branch `gob-2-icon`, `assets/gob-2-icon/coral/icon-1024.png`.
- **Flags:** use Google's Noto Emoji flag images (open licence), not Apple's emoji art. Never write "third world" on screen.
- **No-internet icons:** simple Wi-Fi-off glyphs in Windows and Mac style; no copied system artwork needed.
- **File Explorer (shot 12):** capture the real Windows File Explorer on Sam's PC with a folder named "Brand Reel Footage" containing the same file names as the demo, at realistic sizes without using real disk space (e.g. sparse files). Delete it afterwards.

## Claims (keep true)

- Brutal speed on screen: 10 MB/s (Sam's real result on an 87 Mbps line). Never higher.
- Safe: resumes after drops/outages, whole Dropbox folders in one go, files checked before they're saved, free, Windows and Mac.
- Google Drive is not mentioned.
- IDM, FDM and Dropbox appear as Sam's experience ("not solving it for you"), not as claims that they never work.
