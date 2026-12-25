# The installed Windows app with the speech model from before the current one: Yap starts, dictates into Notepad with it,
# fetches the current model on its own ten minutes after the start, and after the next start dictates with that one.
# Run after tests\windows-smoke.ps1 (Yap installed). About 20 minutes, most of it waiting for the app's own timer.
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results')
$exe = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'Yap.exe' -Recurse | Select-Object -First 1 -ExpandProperty FullName
if (-not $exe) { throw 'Install Yap first (tests\windows-smoke.ps1).' }
$config = Join-Path (Split-Path $exe) 'resources\app\license-config.json'
$license = Get-Content $config -Raw | ConvertFrom-Json; $license.launched = $false
[IO.File]::WriteAllText($config, ($license | ConvertTo-Json -Depth 5))
Get-Process Yap, hotkeys, speech -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 2
$data = Join-Path $env:APPDATA 'Yap'; $speech = Join-Path $data 'speech'
if (Test-Path $speech) { Remove-Item $speech -Recurse -Force }
& node (Join-Path $PSScriptRoot 'windows-model-before.cjs') $data; if ($LASTEXITCODE) { throw 'The model before could not be fetched' }
$pins = (Get-Content (Join-Path $PSScriptRoot '..\native-speech.json') -Raw | ConvertFrom-Json).windows
$old = Join-Path $speech $pins.previous.revision; $new = Join-Path $speech $pins.revision; $notes = Join-Path $speech 'model-change.json'
$wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
$health = Join-Path $data 'health\events.json'; $since = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
function Rows { if (Test-Path $health) { @(Get-Content $health -Raw | ConvertFrom-Json | ForEach-Object { $_ }) | Where-Object { $_.at -ge $since -and $_.event -eq 'speech-model' } } }
function Start-Yap {
  Start-Process $exe -ArgumentList '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
  $deadline = (Get-Date).AddSeconds(60); while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
  Start-Sleep -Seconds 15
}
function Dictate([string]$when) {
  $output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'windows-desktop.ps1') -Scenario dictate -HoldMs 9000 -WaitMs 240000 2>&1 | Out-String
  $line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
  if (-not $line) { Write-Host $output; throw "No result $when" }
  $result = $line.Substring(7) | ConvertFrom-Json
  if ($result.error -or $result.text -notmatch 'voice dictation test\. My spoken words? stay on this device') { throw "Not typed ${when}: $($result.error) '$($result.text)'" }
  Write-Host "${when}: typed '$($result.text.Trim())' $($result.waitedMs) ms after the key came up"
}
Start-Yap; $started = Get-Date
Dictate 'with the model before'
if (Test-Path $new) { throw 'The app fetched the current model before its time' }
$deadline = $started.AddMinutes(18)
while ((Get-Date) -lt $deadline -and -not (@(Rows) | Where-Object { $_.outcome -eq 'fetched' })) { Start-Sleep -Seconds 10 }
Write-Host "speech-model rows after $([math]::Round(((Get-Date) - $started).TotalMinutes, 1)) minutes: $(@(Rows) | ForEach-Object { $_.outcome })"
if (-not (@(Rows) | Where-Object { $_.outcome -eq 'fetched' })) { throw 'The app did not fetch the current model on its own' }
if (-not (Test-Path (Join-Path $old $pins.previous.cacheDirectory))) { throw 'The model before went too early' }
Dictate 'right after the download'
Get-Process Yap, hotkeys, speech -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 3
Start-Yap; Dictate 'with the current model'
Start-Sleep -Seconds 2
$count = Get-Content $notes -Raw | ConvertFrom-Json
Write-Host "model-change.json: $(Get-Content $notes -Raw)"
if ($count.revision -ne $pins.revision -or $count.words -lt 1 -or $count.tries -ne 0) { throw 'The current model did not write that dictation' }
Copy-Item (Split-Path $health) (Join-Path $results 'model-change-health') -Recurse -Force
Get-Process Yap, hotkeys, speech -ErrorAction SilentlyContinue | Stop-Process -Force
Write-Host 'PASS: the installed app dictated with its old model, fetched the current one on its own and dictated with it after the next start.'
