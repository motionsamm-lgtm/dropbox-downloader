#!/bin/bash
# Run GOB 1.2.4's own Mac replacement helper (install-update.sh) against the
# new 2.0 archive and check the result launches and keeps 1.x data.
set -euo pipefail
archive="$1"
version="$2"
asset="$3"   # GOB-Mac-Intel.zip or GOB-Mac-Apple-Silicon.zip
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
base=https://github.com/motionsamm-lgtm/dropbox-downloader/releases/download/gob-v1.2.4
curl --fail --silent --show-error --location --retry 3 "$base/gob-update.json" -o "$work/manifest.json"
key=$([ "$asset" = GOB-Mac-Intel.zip ] && echo mac-x64 || echo mac-arm64)
sha=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['assets'][sys.argv[2]]['sha256'])" "$work/manifest.json" "$key")
curl --fail --silent --show-error --location --retry 3 "$base/$asset" -o "$work/old.zip"
printf '%s  %s\n' "$sha" "$work/old.zip" | shasum -a 256 -c -
ditto -x -k "$work/old.zip" "$work/old"
app="$work/old/GOB for Mac/GOB.app"
test -f "$app/Contents/Resources/install-update.sh"
history="$HOME/Library/Application Support/Dropbox Downloader Mac"
mkdir -p "$history"
printf 'keep my saved history' > "$history/ci-upgrade-sentinel.txt"
before="$(shasum -a 256 "$history/ci-upgrade-sentinel.txt")"
bash "$app/Contents/Resources/install-update.sh" "$archive" "$app" 999999
actual=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")
test "$actual" = "$version"
codesign --verify --strict --deep "$app"
test -x "$app/Contents/Resources/bin/aria2c"
test "$(shasum -a 256 "$history/ci-upgrade-sentinel.txt")" = "$before"
sleep 5
pkill -f "$app/Contents/MacOS/GOB" || true
"$app/Contents/MacOS/GOB" --smoke-test
printf '%s\n' "PASS: GOB 1.2.4's Mac replacement helper installed $version; signature valid, app launches, 1.x data kept."
