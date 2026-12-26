# Long record on a real Windows, with the installed app (Dec 24 2026, before the first Windows release that carries it).
# A numbered text (ci/make-recordings.ps1 long-record.wav) plays in place of a microphone, so a lost or doubled stretch
# shows in the words (tests/windows-long-record.cjs). It checks that:
#   1. a hands-free dictation extended by a click on Long record in the bar goes on past one part (over 4 minutes), the
#      app being dictated into keeps the front, Ctrl+Win ends it, and every point is written once, in order;
#   2. Yap ended hard in the middle of an extended recording loses nothing: at the next start its audio stands in History
#      in its parts, and Retry there writes all of it into that one entry;
#   3. a dictation nobody extends says when it stops, stops by itself at 5 minutes and is written, as before.
# The steps long_record and dictation_limit are read from the install's own step file: a test machine sends nothing.
# Run after tests\windows-dictation.ps1 (long.yml), which leaves the installed copy in preview.
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results\long')
$driver = Join-Path $PSScriptRoot 'windows-desktop.ps1'
$reader = Join-Path $PSScriptRoot 'windows-long-record.cjs'
$exe = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'Yap.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
if (-not $exe) { throw 'Install Yap first (tests\windows-smoke.ps1).' }
$wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\long-record.wav')).Path
$fixture = Get-Content (Join-Path $PSScriptRoot 'fixtures\long-record.json') -Raw | ConvertFrom-Json
$userData = Join-Path $env:APPDATA 'Yap'
$stepsFile = Join-Path $userData 'app-steps.json'
$check = [ordered]@{ pointSeconds = $fixture.pointSeconds }
$failures = @()

function End-Hard { Get-Process Yap, hotkeys, speech -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 3 }
function Times([string]$id) {
  if (-not (Test-Path $stepsFile)) { return 0 }
  $step = (Get-Content $stepsFile -Raw | ConvertFrom-Json).steps.PSObject.Properties[$id]
  if ($step) { return [int]$step.Value.times } else { return 0 }
}
# Each check begins with a fresh try, so its minutes never stand in the way of a recording longer than they are.
function Start-Yap {
  End-Hard
  [IO.File]::WriteAllText((Join-Path $userData 'try.json'), "{`"usedMs`":0,`"closed`":false,`"firstAt`":$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())}")
  Start-Process $exe -ArgumentList '--opened-at-login', '--force-renderer-accessibility', '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
  if (-not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { throw 'The hotkey helper did not start' }
  Start-Sleep -Seconds 15
}
function Drive([string]$label, [string[]]$arguments) {
  $output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver @arguments -ShotDir $results 2>&1 | Out-String
  $line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
  if (-not $line) { Write-Host $output; throw "The desktop driver gave no result ($label)" }
  Write-Host "${label}: $($line.Substring(7))"
  $result = $line.Substring(7) | ConvertFrom-Json
  if ($result.error) { throw "${label}: $($result.error)" }
  return $result
}
function Row { node $reader row $userData | ConvertFrom-Json }
# The newest entry is written: its status says where its text went. Waits for the recognizer on a slow machine.
function Wait-Written([int]$seconds) {
  $until = (Get-Date).AddSeconds($seconds)
  do { $row = Row; if ($row -and $row.text -and $row.status -ne 'audio-saved') { return $row }; Start-Sleep -Seconds 5 } while ((Get-Date) -lt $until)
  return $row
}
function Check-Text([string]$label, [double]$seconds) {
  $said = node $reader check $userData $seconds $fixture.pointSeconds
  $code = $LASTEXITCODE
  Write-Host "${label}: $($said -join "`n")"
  $check[$label] = ($said | Select-Object -First 1 | ConvertFrom-Json)
  if ($code) { $script:failures += "${label}: $($check[$label].problems -join '; ')" }
}

try {
  # 1. Extended by a click, past one part, ended by the key.
  Remove-Item $stepsFile -Force -ErrorAction SilentlyContinue
  Start-Yap
  $before = (Row).entries
  $one = Drive 'extended' @('-Scenario', 'long', '-HoldMs', '262000', '-ExtendMs', '6000', '-End', 'key', '-WaitMs', '90000')
  if (-not $one.button) { $failures += 'Long record was not in the bar of a hands-free dictation' }
  if ($one.frontAfterClick -ne 'notepad') { $failures += "The click on Long record took the front from Notepad ($($one.frontAfterClick))" }
  $row = Wait-Written 300
  $check.extendedRow = @{ status = $row.status; recordingMs = $row.recordingMs; processingMs = $row.processingMs; typed = $one.typed; newEntries = $row.entries - $before }
  if ($row.entries - $before -ne 1) { $failures += "The extended dictation left $($row.entries - $before) entries in History, not 1" }
  if ($row.recordingMs -lt 255000) { $failures += "Only $($row.recordingMs) ms of 262000 were kept" }
  if ($one.typed -eq 0 -and $row.processingMs -lt 60000) { $failures += "The text was ready $($row.processingMs) ms after the stop and was not typed" }
  Check-Text 'extended text' ($row.recordingMs / 1000)
  if ((Times 'long_record') -ne 1) { $failures += "long_record was reported $(Times 'long_record') times, not 1" }

  # 2. Ended hard in the second part. The next start finds the audio; Retry in History writes it.
  Start-Yap
  $before = (Row).entries
  $two = Drive 'ended hard' @('-Scenario', 'long', '-HoldMs', '262000', '-ExtendMs', '6000', '-End', 'kill', '-WaitMs', '1000')
  if (-not $two.button) { $failures += 'Long record was not in the bar before the hard end' }
  Start-Yap
  $row = Row
  $check.recovered = @{ status = $row.status; recordingMs = $row.recordingMs; parts = @($row.parts).Count; newEntries = $row.entries - $before }
  if ($row.status -ne 'audio-saved') { $failures += "After the hard end the recording stands in History as '$($row.status)', not audio-saved" }
  if (@($row.parts).Count -lt 2) { $failures += "After the hard end History holds $(@($row.parts).Count) part(s), not 2" }
  if ($row.recordingMs -lt 255000) { $failures += "The hard end lost more than the last seconds: $($row.recordingMs) ms of $($two.recordedMs) are in History" }
  # A second launch opens the window of the Yap that runs.
  Start-Process $exe | Out-Null
  Start-Sleep -Seconds 6
  $press = Drive 'retry' @('-Scenario', 'press', '-Buttons', 'History|Retry')
  if (-not $press.Retry) { $failures += 'History offers no Retry for the recording' }
  $row = Wait-Written 400
  $check.retried = @{ status = $row.status; processingMs = $row.processingMs; newEntries = $row.entries - $before }
  if ($row.entries - $before -ne 1) { $failures += "Retry left $($row.entries - $before) entries for one recording" }
  Check-Text 'text after Retry' ($row.recordingMs / 1000)

  # 3. Never extended: warned, stopped at 5 minutes, written.
  Start-Yap
  $three = Drive 'limit' @('-Scenario', 'long', '-HoldMs', '303000', '-ExtendMs', '0', '-End', 'limit', '-WaitMs', '240000')
  if (-not $three.offered) { $failures += 'From 3:30 the bar did not offer Long record' }
  $row = Wait-Written 120
  $check.limitRow = @{ status = $row.status; recordingMs = $row.recordingMs; typed = $three.typed }
  if ($three.typed -eq 0) { $failures += 'The dictation that reached 5 minutes was not typed' }
  if ([math]::Abs($row.recordingMs - 300000) -gt 3000) { $failures += "The dictation stopped at $($row.recordingMs) ms, not 300000" }
  Check-Text 'text at the limit' 300
  if ((Times 'dictation_limit') -ne 1) { $failures += "dictation_limit was reported $(Times 'dictation_limit') times, not 1" }
} catch { $failures += "$_" } finally {
  $health = Join-Path $userData 'health'
  if (Test-Path $health) { Copy-Item -Recurse -Force $health (Join-Path $results 'health') }
  End-Hard
  $check | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $results 'long.json')
  Write-Host "long: $($check | ConvertTo-Json -Compress -Depth 6)"
}
if ($failures.Count) { $failures | ForEach-Object { Write-Host "FAIL: $_" }; throw "$($failures.Count) Long record check(s) failed" }
Write-Host 'PASS: Long record on Windows: extended by a click and ended by the key, ended hard and finished with Retry, and a dictation at its 5-minute limit; every point written once and in order.'
