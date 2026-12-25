# End-to-end dictation on Windows with the installed app (CI or any Windows PC):
# hold Ctrl+Win over Notepad while Yap records a sample voice, release, and check that
# the transcript is typed into Notepad. Chromium's fake capture device plays
# tests\fixtures\sandbox-dictation.wav in place of a microphone, and the installed
# copy's license-config.json is switched to preview so no subscription is needed.
# Everything else is the installed release as a customer runs it.
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Save-Screen([string]$name) {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $bitmap.Save((Join-Path $results "$name.png")); $graphics.Dispose(); $bitmap.Dispose()
}
$exe = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'Yap.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
if (-not $exe) { throw 'Install Yap first (tests\windows-smoke.ps1).' }
$config = Join-Path (Split-Path $exe) 'resources\app\license-config.json'
$license = Get-Content $config -Raw | ConvertFrom-Json
$license.launched = $false
[IO.File]::WriteAllText($config, ($license | ConvertTo-Json -Depth 5))
Write-Host 'Licensing switched to preview for this test only.'

Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
$wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
Start-Process $exe -ArgumentList '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
if (-not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Save-Screen 'dictation-failure'; throw 'The hotkey helper did not start' }
Start-Sleep -Seconds 15

$driver = Join-Path $PSScriptRoot 'windows-desktop.ps1'
$output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver -Scenario dictate -HoldMs 9000 -WaitMs 240000 2>&1 | Out-String
Save-Screen 'dictation'
$health = Join-Path $env:APPDATA 'Yap\health'
if (Test-Path $health) { Copy-Item -Recurse -Force $health (Join-Path $results 'dictation-health') }
Get-Process Yap -ErrorAction SilentlyContinue | Stop-Process -Force
$line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
if (-not $line) { Write-Host $output; throw 'The desktop driver gave no result' }
$result = $line.Substring(7) | ConvertFrom-Json
Write-Host "dictation: $($line.Substring(7))"
if ($result.error) { throw $result.error }
if (-not $result.notepadFront) { throw 'Notepad did not come to the front' }
if ($result.text -notmatch 'voice dictation test\. My spoken words? stay on this device') { throw "Notepad does not contain the dictated sentence: '$($result.text)'" }
Write-Host "PASS: Ctrl+Win over Notepad recorded the sample voice, the installed app transcribed it and typed '$($result.text.Trim())' into Notepad ($($result.waitedMs) ms after release)."

# Your words (custom-words.mjs, the release after 0.7.88): the words as the Words section saves them, the same sample
# voice. "VoiceDictation" (a capital inside it shows where its parts join) is written for "voice dictation", and
# "Krstić" for "spoken", taught as how Yap writes it, in what is typed into Notepad. The file is this test's alone.
# Check the intact installation before deliberately blocking its key watcher below.
Get-Process hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
$wordsSince = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$words = Join-Path $env:APPDATA 'Yap\custom-words.json'
if (Test-Path $words) { throw 'The words check needs a test profile without an existing custom-words.json.' }
[IO.File]::WriteAllText($words, '{"words":[{"word":"VoiceDictation","heard":[]},{"word":"Krstić","heard":["spoken"]}],"declined":[]}', (New-Object System.Text.UTF8Encoding $false))
try {
  Start-Process $exe -ArgumentList '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
  if (-not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Save-Screen 'dictation-words-failure'; throw 'The hotkey helper did not start for the words check' }
  Start-Sleep -Seconds 15
  $output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver -Scenario dictate -HoldMs 9000 -WaitMs 240000 2>&1 | Out-String
  Save-Screen 'dictation-words'
  Get-Process Yap -ErrorAction SilentlyContinue | Stop-Process -Force
} finally {
  if (Test-Path $health) { Copy-Item -Recurse -Force $health (Join-Path $results 'dictation-words-health') }
  Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
  Remove-Item $words -Force -ErrorAction SilentlyContinue
}
$line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
if (-not $line) { Write-Host $output; throw 'The desktop driver gave no result for the words check' }
$result = $line.Substring(7) | ConvertFrom-Json
Write-Host "words dictation: $($line.Substring(7))"
if ($result.error) { throw $result.error }
if (-not $result.notepadFront) { throw 'Notepad did not come to the front for the words check' }
if ($result.text -notmatch 'VoiceDictation test\. My Krstić words? stay on this device') {
  $eventsFile = Join-Path $health 'events.json'
  if (Test-Path $eventsFile) {
    $wordEvents = @(Get-Content $eventsFile -Raw | ConvertFrom-Json) | Where-Object { $_.at -ge $wordsSince }
    Write-Host ($wordEvents | ConvertTo-Json -Depth 4 -Compress)
  }
  throw "Notepad does not hold the person's words: '$($result.text)'"
}
Write-Host "PASS: with two words saved, the installed app typed '$($result.text.Trim())' into Notepad."

# The key watcher kept from starting (as security software that quarantines it does): Yap says why in its health log
# and listens for the backup key Ctrl+Alt+Space through Windows' own shortcuts, tap to start and tap to finish.
$watcher = Get-ChildItem -Path (Split-Path $exe) -Filter 'hotkeys.exe' -Recurse | Select-Object -First 1 -ExpandProperty FullName
Get-Process hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
Rename-Item $watcher 'hotkeys.exe.blocked'
try {
  Start-Process $exe -ArgumentList '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
  Start-Sleep -Seconds 25
  if (Get-Process hotkeys -ErrorAction SilentlyContinue) { throw 'The key watcher should not be running' }
  $output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver -Scenario dictate -Keys backup -HoldMs 9000 -WaitMs 240000 2>&1 | Out-String
  Save-Screen 'dictation-backup'
  Start-Sleep -Seconds 2
  $events = Get-Content (Join-Path $health 'events.json') -Raw
  if (Test-Path $health) { Copy-Item -Recurse -Force $health (Join-Path $results 'dictation-backup-health') }
  Get-Process Yap -ErrorAction SilentlyContinue | Stop-Process -Force
} finally { Rename-Item "$watcher.blocked" 'hotkeys.exe' -ErrorAction SilentlyContinue }
$line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
if (-not $line) { Write-Host $output; throw 'The desktop driver gave no result for the backup key' }
$result = $line.Substring(7) | ConvertFrom-Json
Write-Host "backup dictation: $($line.Substring(7))"
if ($result.error) { throw $result.error }
if ($events -notmatch '"event":"key-watcher"[^}]*"outcome":"missing"') { throw 'The health log does not say the key watcher could not start' }
if ($events -notmatch '"event":"key-backup"[^}]*"outcome":"on"') { throw 'The backup key was not registered' }
if ($result.text -notmatch 'voice dictation test\. My spoken words? stay on this device') { throw "Notepad does not contain the sentence dictated with the backup key: '$($result.text)'" }
Write-Host "PASS: with the key watcher kept from starting, Yap reported why (missing), and Ctrl+Alt+Space tapped twice over Notepad typed '$($result.text.Trim())'."

# A PC with no microphone to give (this runner has none without Chromium's stand-in): a press cannot open one. Yap
# keeps that press with its cause (microphone.json trouble), writes what Windows answered into its health log, and the
# bar names the cause (0.7.75, Nov 10 2026: until then it said "Microphone unavailable" whatever was wrong, and an
# install whose permission read "granted" pressed five times without learning why). A runner that does have a capture
# device records instead, which is no failure of Yap's: the check then says so and passes.
$microphone = Join-Path $env:APPDATA 'Yap\microphone.json'
Remove-Item $microphone -Force -ErrorAction SilentlyContinue
$since = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
Start-Process $exe | Out-Null
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
if (-not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Save-Screen 'no-microphone-failure'; throw 'The hotkey helper did not start for the no-microphone check' }
Start-Sleep -Seconds 15
$output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver -Scenario dictate -HoldMs 3000 -WaitMs 6000 2>&1 | Out-String
Start-Sleep -Seconds 2
Save-Screen 'no-microphone'
# Only this launch's rows: the dictations above recorded with the stand-in microphone.
$rows = @(Get-Content (Join-Path $health 'events.json') -Raw | ConvertFrom-Json) | Where-Object { $_.at -ge $since }
if (Test-Path $health) { Copy-Item -Recurse -Force $health (Join-Path $results 'no-microphone-health') }
$kept = if (Test-Path $microphone) { Get-Content $microphone -Raw } else { '' }
Get-Process Yap -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-Item $microphone -Force -ErrorAction SilentlyContinue
$causes = 'missing', 'refused', 'busy', 'unreadable', 'audio', 'other'
$failed = @($rows | Where-Object { $_.event -eq 'microphone-failed' }) | Select-Object -Last 1
if ($failed) {
  Write-Host "microphone-failed: $($failed | ConvertTo-Json -Compress)"
  Write-Host "microphone.json: $kept"
  if ($causes -notcontains $failed.outcome) { throw "The health log names no cause for the microphone that would not open: $($failed | ConvertTo-Json -Compress)" }
  $trouble = ($kept | ConvertFrom-Json).trouble
  if ($causes -notcontains $trouble.cause) { throw "Yap did not keep the press that could not open the microphone: $kept" }
  Write-Host "PASS: with no microphone to open, Yap named the cause ($($failed.outcome); Windows answered $($failed.reason) at the $($failed.stage) stage), and kept it for setup."
} elseif (@($rows | Where-Object { $_.event -eq 'capture-state' -and $_.state -eq 'recording' }).Count -gt 0) {
  Write-Host 'PASS (nothing to check): this machine gave Yap a microphone without the stand-in, so the press recorded.'
} else { Write-Host $output; Write-Host ($rows | ConvertTo-Json -Compress); throw 'A press without a microphone neither recorded nor said why' }
