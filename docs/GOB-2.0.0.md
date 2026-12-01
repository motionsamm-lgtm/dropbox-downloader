# GOB 2.0 — a brand-new GOB

GOB 2.0 is rebuilt from the ground up: one app for Windows and Mac, a new retro look, working Google Drive downloads, and faster, steadier transfers.

## What's new

- **Google Drive works now — no sign-in.** Paste a public Drive file or folder link ("Anyone with the link") and GOB downloads it the same way your browser does. Every file is checked against Google's own MD5 fingerprint.
- **If Google slows things down, GOB waits instead of failing.** When Google rate-limits, Drive downloads pause on their own and show a countdown ("Google is rate-limiting. Retrying in 4:32"), then carry on from where they stopped. Dropbox downloads keep going meanwhile.
- **Popular Drive files:** if Google says a file was downloaded too many times today, that one file is marked "Quota (retry later)" and the rest of the folder keeps going.
- **Faster folders.** Dropbox folders download 3 files at a time (4 with Brutal speed), sharing the connections fairly. One slow file no longer slows down the whole folder.
- **Several downloads at once** (2 by default, up to 4 in Settings).
- **No more "stuck at 99%".** GOB drops connections that slow to a trickle and reopens them automatically.
- **Brutal speed doesn't collapse any more.** If Dropbox pushes back, GOB eases off for a bit and then speeds back up, instead of dropping to one connection for the rest of the download.
- **Keeps trying.** Network hiccups, sleep and Wi-Fi drops pause the download and it continues by itself when the connection is back. Closing GOB keeps your progress; it continues next time you open it.
- **New retro interface** with three themes (Retro Pink, 80s Coral, Night Matte), drag-and-drop links, clipboard link detection, History with search, and a live total-speed readout.
- **One ZIP option for folders** that works on both Windows and Mac, and is checked file by file before GOB tidies up.

## Installing

- **Windows:** in GOB 1.2.4, choose *Check for updates* then *Update GOB* — it installs 2.0 for you. Or download **GOB-Setup.exe** below and run it. Your old 1.x install is replaced; your old download history stays in its old folder (GOB 2.0 shows a button to open it).
- **Mac:** use *Update* in GOB 1.2.4, or download **GOB-Mac-Apple-Silicon.zip** (M1/M2/M3/M4 Macs) or **GOB-Mac-Intel.zip**, unzip, and drag GOB to Applications. The app is not notarized by Apple: the first time, right-click GOB → Open.
- **Portable Windows version:** **GOB-Windows-Portable.zip** — unzip anywhere and run GOB.exe.

## Good to know

- GOB never asks for a Google or Dropbox account. Links must be shared publicly.
- Google Drive may limit very popular files or very heavy use from one connection. GOB handles this by waiting; there is nothing you need to do.
- GOB 1.x history is not converted; it stays in its old folder untouched.
