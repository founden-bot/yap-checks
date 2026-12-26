# Update install on Windows, the way windows-update.cjs runs it: the running app quits, the
# downloaded installer runs silently for the current user with --updated --force-run, replaces
# the app while its helpers are gone, and starts the new copy by itself.
$ErrorActionPreference = 'Stop'
$installer = Get-ChildItem (Join-Path $PSScriptRoot '..\dist-win') -Filter 'Yap-*-win-x64.exe' | Select-Object -First 1
$exe = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'Yap.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
if (-not $installer -or -not $exe) { throw 'Build and install Yap first.' }
Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Process $exe | Out-Null
$deadline = (Get-Date).AddSeconds(45)
while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
$before = @(Get-Process Yap | Select-Object -ExpandProperty Id)
# Change one installed file so a real reinstall is visible (installers keep files' build times).
$config = Join-Path (Split-Path $exe) 'resources\app\license-config.json'
$license = Get-Content $config -Raw | ConvertFrom-Json
$license.trialDays = 999
[IO.File]::WriteAllText($config, ($license | ConvertTo-Json -Depth 5))
# Exactly the engine's command: a short pause, then the silent per-user install that reopens the app.
$command = "ping -n 3 127.0.0.1 >nul & `"$($installer.FullName)`" /S --updated --force-run"
Start-Process -FilePath $env:ComSpec -ArgumentList '/d', '/s', '/c', "`"$command`"" -WindowStyle Hidden | Out-Null
# The app quits for the update (its helpers exit when their stdin closes).
Get-Process Yap -ErrorAction SilentlyContinue | Stop-Process -Force
$deadline = (Get-Date).AddSeconds(120)
do {
  Start-Sleep -Seconds 2
  $after = @(Get-Process Yap -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id })
} while ((Get-Date) -lt $deadline -and (-not $after.Count -or -not (Get-Process hotkeys -ErrorAction SilentlyContinue)))
if (-not $after.Count) { throw 'The app did not start again after the silent update install' }
if ((Get-Content $config -Raw | ConvertFrom-Json).trialDays -eq 999) { throw 'The installer did not replace the app' }
Write-Host "PASS: the silent update install replaced the app and started it again (pid $($after[0].Id))."
Get-Process Yap -ErrorAction SilentlyContinue | Stop-Process -Force
