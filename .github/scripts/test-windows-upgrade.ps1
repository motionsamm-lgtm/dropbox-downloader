# Pre-release gate (build plan 8.5): install the real GOB 1.2.4, give it a
# partial download, then run 1.2.4's own updater (legacy/windows/GOB-Update.ps1,
# the script embedded in 1.2.4's GOB.exe) in Install mode against a manifest
# that points at this build's GOB.exe on a test pre-release tag. Only the
# manifest address differs from production; validation, SHA-256 check,
# GUI-exit wait and the Inno flags are 1.2.4's real code.
param([string]$TestManifestUrl, [string]$Version)
$ErrorActionPreference = 'Stop'
$base = 'https://github.com/motionsamm-lgtm/dropbox-downloader/releases/download/gob-v1.2.4'
$oldManifest = Invoke-RestMethod "$base/gob-update.json"
$old = Join-Path $env:RUNNER_TEMP 'GOB-1.2.4-Setup.exe'
Invoke-WebRequest $oldManifest.assets.windows.url -OutFile $old -UseBasicParsing
if ((Get-FileHash $old -Algorithm SHA256).Hash.ToLowerInvariant() -ne $oldManifest.assets.windows.sha256) { throw '1.2.4 installer digest mismatch.' }
$dir = Join-Path $env:LOCALAPPDATA 'Programs\GOB'
$app = Join-Path $dir 'GOB.exe'
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{C46118B1-B164-42ED-8CA7-687DC2ED8B75}_is1'
function Stop-GOB { Get-Process GOB -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2 }

# User data and an unfinished download that must survive.
$history = Join-Path $env:LOCALAPPDATA 'DropboxDownloader\History'
New-Item -ItemType Directory -Force $history | Out-Null
$sentinel = Join-Path $history 'ci-upgrade-history.txt'
'Existing 1.x history must survive the 2.0 upgrade.' | Set-Content $sentinel
$downloads = Join-Path $env:RUNNER_TEMP 'Footage'
New-Item -ItemType Directory -Force $downloads | Out-Null
$partial = Join-Path $downloads 'Interview.mov.0123456789abcdef.part'
[IO.File]::WriteAllBytes($partial, [byte[]](1..200))
'{}' | Set-Content "$partial.aria2"
'{"Size":1000,"Prefix":"x","Tag":"","SourceKey":"y"}' | Set-Content "$partial.resume.json"
$keep = @($sentinel, $partial, "$partial.aria2", "$partial.resume.json") | ForEach-Object { @{Path=$_; Hash=(Get-FileHash $_).Hash} }

$p = Start-Process $old -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru
if (-not $p.WaitForExit(120000) -or $p.ExitCode) { throw '1.2.4 install failed.' }
Stop-GOB
if (-not (Test-Path (Join-Path $dir 'Dropbox-Downloader-GUI.ps1')) -and -not (Test-Path (Join-Path $dir 'aria2c.exe'))) { Write-Host 'Note: 1.2.4 embeds its scripts in GOB.exe.' }
$oldVersion = (Get-ItemProperty $uninstallKey).DisplayVersion
if ($oldVersion -ne '1.2.4') { throw "Expected 1.2.4 installed, found '$oldVersion'." }

# Run 1.2.4's real updater with only the manifest address replaced.
$updater = Get-Content (Join-Path $PSScriptRoot '..\..\legacy\windows\GOB-Update.ps1') -Raw
$prod = "'https://github.com/motionsamm-lgtm/dropbox-downloader/releases/latest/download/gob-update.json'"
if (-not $updater.Contains($prod)) { throw '1.2.4 updater source changed unexpectedly.' }
$patched = Join-Path $env:RUNNER_TEMP 'GOB-Update-1.2.4-test.ps1'
[IO.File]::WriteAllText($patched, $updater.Replace($prod, "'$TestManifestUrl'"), [Text.UTF8Encoding]::new($true))
$gui = Start-Process cmd.exe -ArgumentList '/c ping -n 6 127.0.0.1 >nul' -PassThru   # stands in for the 1.2.4 window
$request = [Guid]::NewGuid().ToString('N')
$u = Start-Process powershell.exe -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $patched, '-Mode', 'Install', '-GuiPid', $gui.Id, '-RequestId', $request) -PassThru
if (-not $u.WaitForExit(300000) -or $u.ExitCode) { Get-Content (Join-Path $env:LOCALAPPDATA 'GOB\update-state.json') -ErrorAction SilentlyContinue; throw '1.2.4 updater failed.' }
$state = Get-Content (Join-Path $env:LOCALAPPDATA 'GOB\update-state.json') -Raw | ConvertFrom-Json
if ($state.status -ne 'Installed') { throw "1.2.4 updater ended in state '$($state.status)': $($state.message) $($state.details)" }

# The installer it launched runs on its own; wait for 2.0 to land.
$until = (Get-Date).AddMinutes(5)
do {
  Start-Sleep -Seconds 2
  $v = try { (Get-ItemProperty $uninstallKey -ErrorAction Stop).DisplayVersion } catch { '' }
} while ($v -ne $Version -and (Get-Date) -lt $until)
if ($v -ne $Version) { throw "Upgrade did not finish: Apps & features shows '$v'." }
Start-Sleep -Seconds 8
$launched = @(Get-Process GOB -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app })
if (-not $launched.Count) { throw 'GOB 2.0 did not reopen after the silent update.' }
Stop-GOB

$product = (Get-Item $app).VersionInfo.ProductVersion
if ($product -notlike "$Version*") { throw "GOB.exe reports '$product'." }
$entries = @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -like 'GOB*' })
if ($entries.Count -ne 1) { throw "Expected one GOB in Apps & features, found $($entries.Count)." }
$links = @(Get-ChildItem ([Environment]::GetFolderPath('Programs')) -Filter 'GOB*.lnk' -Recurse)
if ($links.Count -ne 1) { throw "Expected one GOB Start-menu shortcut, found $($links.Count)." }
if ((New-Object -ComObject WScript.Shell).CreateShortcut($links[0].FullName).TargetPath -ne $app) { throw 'Start-menu shortcut does not point to GOB 2.0.' }
foreach ($leftover in @('aria2c.exe', 'README.txt', 'GOB.ico', 'GOB.png')) { if (Test-Path (Join-Path $dir $leftover)) { throw "Old 1.x program file left behind: $leftover" } }
if (@(Get-ChildItem $dir -Filter *.ps1).Count) { throw 'Old 1.x scripts left behind.' }
if (-not (Test-Path (Join-Path $dir 'resources\bin\aria2c.exe'))) { throw 'GOB 2.0 download engine missing.' }
foreach ($k in $keep) { if ((Get-FileHash $k.Path).Hash -ne $k.Hash) { throw "User file changed: $($k.Path)" } }
$s = Start-Process $app -ArgumentList '--smoke-test' -PassThru
if (-not $s.WaitForExit(60000) -or $s.ExitCode) { throw 'GOB 2.0 failed its smoke test after the upgrade.' }
Write-Host "PASS: real 1.2.4 updater installed $Version in place: one Apps entry, one Start-menu shortcut, old program files gone, GOB reopened, user data and partial downloads intact."
