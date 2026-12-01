# Pre-release gate: install the real GOB 1.2.4, then run the new installer
# exactly the way the 1.2.4 updater (GOB-Update.ps1) launches it.
param([string]$NewSetup, [string]$Version)
$ErrorActionPreference = 'Stop'
$base = 'https://github.com/motionsamm-lgtm/dropbox-downloader/releases/download/gob-v1.2.4'
$manifest = Invoke-RestMethod "$base/gob-update.json"
$old = Join-Path $env:RUNNER_TEMP 'GOB-1.2.4-Setup.exe'
Invoke-WebRequest $manifest.assets.windows.url -OutFile $old -UseBasicParsing
if ((Get-FileHash $old -Algorithm SHA256).Hash.ToLowerInvariant() -ne $manifest.assets.windows.sha256) { throw '1.2.4 installer digest mismatch.' }
$dir = Join-Path $env:LOCALAPPDATA 'Programs\GOB'
$app = Join-Path $dir 'GOB.exe'
function Stop-GOB { Get-Process GOB -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2 }

$history = Join-Path $env:LOCALAPPDATA 'DropboxDownloader\History'
New-Item -ItemType Directory -Force $history | Out-Null
$sentinel = Join-Path $history 'ci-upgrade-history.txt'
'Existing 1.x history must survive the 2.0 upgrade.' | Set-Content $sentinel
$before = (Get-FileHash $sentinel).Hash

$p = Start-Process $old -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru
if (-not $p.WaitForExit(120000) -or $p.ExitCode) { throw '1.2.4 install failed.' }
Stop-GOB
if (-not (Test-Path (Join-Path $dir 'unins000.exe'))) { throw '1.2.4 did not install where expected.' }

# Same arguments as 1.2.4's updater: Start-Process $staged '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /GOBWAITPID=<pid>'
$p = Start-Process $NewSetup -ArgumentList ('/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /GOBWAITPID={0}' -f $PID) -PassThru
if (-not $p.WaitForExit(240000) -or $p.ExitCode) { throw "2.0 installer failed (exit $($p.ExitCode))." }
Start-Sleep -Seconds 5
Stop-GOB

$actual = (Get-Item $app).VersionInfo.ProductVersion
if ($actual -notlike "$Version*") { throw "Upgrade installed '$actual', expected $Version." }
if (Test-Path (Join-Path $dir 'unins000.exe')) { throw 'The old 1.x uninstaller was left behind.' }
if (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{C46118B1-B164-42ED-8CA7-687DC2ED8B75}_is1') { throw 'The old 1.x uninstall entry was left behind.' }
$links = @(Get-ChildItem ([Environment]::GetFolderPath('Programs')) -Filter 'GOB*.lnk' -Recurse)
if ($links.Count -ne 1) { throw "Expected one GOB Start-menu shortcut, found $($links.Count)." }
$target = (New-Object -ComObject WScript.Shell).CreateShortcut($links[0].FullName).TargetPath
if ($target -ne $app) { throw "Start-menu shortcut points to '$target'." }
foreach ($i in 1..2) {
  $s = Start-Process $app -ArgumentList '--smoke-test' -PassThru
  if (-not $s.WaitForExit(60000) -or $s.ExitCode) { throw 'Upgraded app failed its smoke test.' }
}
if ((Get-FileHash $sentinel).Hash -ne $before) { throw 'Upgrade changed 1.x history.' }
Write-Host "PASS: GOB 1.2.4 -> $Version with the 1.2.4 updater's arguments; old install removed, one Start-menu entry, app launches, 1.x data kept."
