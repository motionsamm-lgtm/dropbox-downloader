# After publishing: the real GOB 1.2.4 client discovers, downloads, verifies
# and installs the new release from the public update feed.
param([string]$Version)
$ErrorActionPreference = 'Stop'
$base = 'https://github.com/motionsamm-lgtm/dropbox-downloader/releases/download/gob-v1.2.4'
$zip = Join-Path $env:RUNNER_TEMP 'GOB-1.2.4-Portable.zip'
Invoke-WebRequest "$base/GOB-Windows-Portable.zip" -OutFile $zip -UseBasicParsing
$old = Join-Path $env:RUNNER_TEMP 'GOB 1.2.4'
Expand-Archive $zip $old
$app = Join-Path $old 'GOB.exe'
$state = Join-Path $env:LOCALAPPDATA 'GOB\update-state.json'
$dummy = Start-Process cmd.exe -ArgumentList '/c ping -n 30 127.0.0.1 >nul' -PassThru
# 1.2.4's launcher needs: --update <Check|Install> <pid> <32-hex request id>.
$rid = [Guid]::NewGuid().ToString('N')
function Show-State { if (Test-Path $state) { Write-Host "update-state.json: $(Get-Content $state -Raw)" } }
$check = Start-Process $app -ArgumentList ('--update Check {0} {1}' -f $dummy.Id, $rid) -PassThru
if (-not $check.WaitForExit(60000) -or $check.ExitCode) { Show-State; throw '1.2.4 could not check the production feed.' }
$result = Get-Content $state -Raw | ConvertFrom-Json
if ($result.status -ne 'Available' -or $result.version -ne $Version -or $result.requestId -ne $rid) { Show-State; throw "1.2.4 did not discover $Version ($($result.status) $($result.version))." }
$install = Start-Process $app -ArgumentList ('--update Install {0} {1}' -f $dummy.Id, $rid) -PassThru
if (-not $install.WaitForExit(300000) -or $install.ExitCode) { Show-State; throw '1.2.4 could not launch the verified update.' }
$installed = Join-Path $env:LOCALAPPDATA 'Programs\GOB\GOB.exe'
$until = (Get-Date).AddSeconds(240)
do {
  $v = try { (Get-Item $installed -ErrorAction Stop).VersionInfo.ProductVersion } catch { '' }
  if ($v -like "$Version*") { break }
  Start-Sleep -Seconds 1
} while ((Get-Date) -lt $until)
if ($v -notlike "$Version*") { throw 'The 1.2.4 updater did not install the published version.' }
# The exe gets its new version before Inno Setup has finished copying the
# rest and relaunching GOB: wait for the installer to exit first.
$until = (Get-Date).AddSeconds(180)
while ((Get-Date) -lt $until -and @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'GOB-update*' -or ($_.Path -and $_.Path -like '*\is-*.tmp\*') }).Count) { Start-Sleep -Seconds 1 }
Start-Sleep -Seconds 5
Get-Process GOB -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 3
$s = Start-Process $installed -ArgumentList '--smoke-test' -PassThru
if (-not $s.WaitForExit(60000) -or $s.ExitCode) { throw 'Updated app failed its smoke test.' }
Write-Host "PASS: the real GOB 1.2.4 client updated itself to $Version from the public feed."
