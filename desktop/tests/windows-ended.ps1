# How a run of Yap ended, reported at the next start, and the dictation bar's recoveries (Dec 20 2026). Microsoft
# counted 20 crashes on 8 Microsoft Store PCs in 30 days while Yap's own records held none, so an account that went
# quiet after a day could not be told from one whose app died. On the installed app this checks that:
#   1. a start after a clean run reports nothing (ended_unexpectedly absent);
#   2. a start after Yap was ended hard (as a crash or End task ends it) reports ended_unexpectedly once;
#   3. Windows ending the session (WM_ENDSESSION, then the process ended as Windows ends it) is not counted;
#   4. the dictation bar's process ended under it is replaced and reported as window_recovered, and Ctrl+Win still types.
# The steps are read from the install's own step file (%APPDATA%\Yap\app-steps.json): a test machine records them there
# and sends nothing. Run after tests\windows-dictation.ps1 (ended.yml).
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results\ended')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class YapEnded {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  // What Windows sends each top-level window of a process when the session really ends: WM_QUERYENDSESSION, then
  // WM_ENDSESSION with wParam TRUE (lParam 0: a shutdown, not the close-app request of an installer).
  public static int EndSession(int processId) {
    var windows = new List<IntPtr>();
    EnumWindows((h, p) => { uint pid; GetWindowThreadProcessId(h, out pid); if (pid == processId) windows.Add(h); return true; }, IntPtr.Zero);
    foreach (var h in windows) { IntPtr r; SendMessageTimeout(h, 0x0011, IntPtr.Zero, IntPtr.Zero, 0x0002, 5000, out r); }
    foreach (var h in windows) { IntPtr r; SendMessageTimeout(h, 0x0016, new IntPtr(1), IntPtr.Zero, 0x0002, 5000, out r); }
    return windows.Count;
  }
}
'@
function Save-Screen([string]$name) {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $bitmap.Save((Join-Path $results "$name.png")); $graphics.Dispose(); $bitmap.Dispose()
}
$driver = Join-Path $PSScriptRoot 'windows-desktop.ps1'
function Dictate([string]$label, [int]$waitMs) {
  $output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver -Scenario dictate -HoldMs 3000 -WaitMs $waitMs -ShotDir $results 2>&1 | Out-String
  $line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
  if (-not $line) { Write-Host $output; throw "The desktop driver gave no result ($label)" }
  $press = $line.Substring(7) | ConvertFrom-Json
  Write-Host "${label}: $($press | ConvertTo-Json -Compress -Depth 4)"
  return $press
}
function Yap-Processes {
  @(Get-CimInstance Win32_Process -Filter "Name = 'Yap.exe'" | ForEach-Object { [pscustomobject]@{ Id = [int]$_.ProcessId; Line = [string]$_.CommandLine } })
}
function Main-Process { Yap-Processes | Where-Object { $_.Line -notmatch '--type=' } | Select-Object -First 1 }
function Start-Yap {
  Start-Process $exe -ArgumentList '--opened-at-login', '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
  if (-not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Save-Screen 'ended-no-helper'; throw 'The hotkey helper did not start' }
  Start-Sleep -Seconds 12
}
function End-Hard { Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 3 }
function Times([string]$id) {
  if (-not (Test-Path $stepsFile)) { return 0 }
  $steps = (Get-Content $stepsFile -Raw | ConvertFrom-Json).steps
  $step = $steps.PSObject.Properties[$id]
  if ($step) { return [int]$step.Value.times } else { return 0 }
}

$exe = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'Yap.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
if (-not $exe) { throw 'Install Yap first (tests\windows-smoke.ps1).' }
$config = Get-Content (Join-Path (Split-Path $exe) 'resources\app\license-config.json') -Raw | ConvertFrom-Json
foreach ($id in 'ended_unexpectedly', 'window_recovered', 'recovery_paused') {
  if ($config.steps.ids -notcontains $id) { throw "The installed app does not know the step $id" }
}
$wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
$userData = Join-Path $env:APPDATA 'Yap'
$stepsFile = Join-Path $userData 'app-steps.json'
$healthFile = Join-Path $userData 'health\events.json'
$check = [ordered]@{}
$failures = @()
End-Hard
# A fresh try, so the dictations below are not stopped by the try's minutes.
[IO.File]::WriteAllText((Join-Path $userData 'try.json'), "{`"usedMs`":0,`"closed`":false,`"firstAt`":$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())}")
Remove-Item $stepsFile -Force -ErrorAction SilentlyContinue
# The run before this check ended cleanly (Yap quit by itself).
$now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
New-Item -ItemType Directory -Force (Split-Path $healthFile) | Out-Null
[IO.File]::WriteAllText($healthFile, "[{`"event`":`"launch`",`"at`":$($now - 60000)},{`"event`":`"shutdown`",`"at`":$($now - 1000)}]")
try {
  # 1. After a clean run: nothing to report.
  Start-Yap
  $check.afterCleanRun = Times 'ended_unexpectedly'
  if ($check.afterCleanRun -ne 0) { $failures += "A start after a clean run reported ended_unexpectedly ($($check.afterCleanRun))" }
  # 2. Ended hard, as a crash or End task ends it: the next start reports it once.
  End-Hard
  Start-Yap
  $check.afterHardEnd = Times 'ended_unexpectedly'
  if ($check.afterHardEnd -ne 1) { $failures += "A start after Yap was ended hard reported ended_unexpectedly $($check.afterHardEnd) times, not 1" }
  # 3. Windows ends the session, then ends the process: not counted at the next start.
  $main = Main-Process
  $check.sessionEndWindows = [YapEnded]::EndSession($main.Id)
  Start-Sleep -Seconds 2
  $check.sessionEndInLog = [bool]((Get-Content $healthFile -Raw | ConvertFrom-Json) | Where-Object { $_.event -eq 'session-end' })
  End-Hard
  Start-Yap
  $check.afterSessionEnd = Times 'ended_unexpectedly'
  if (-not $check.sessionEndInLog) { $failures += 'WM_ENDSESSION left no session-end record in the health log' }
  if ($check.afterSessionEnd -ne 1) { $failures += "A start after Windows ended the session counted it: ended_unexpectedly $($check.afterSessionEnd), not 1" }
  # 4. The dictation bar's process ends under it: Yap replaces the bar, reports it, and the key still dictates.
  $renderers = @(Yap-Processes | Where-Object { $_.Line -match '--type=renderer' })
  $check.renderersEnded = $renderers.Count
  if (-not $renderers.Count) { throw 'No renderer process of Yap was found' }
  $renderers | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 10
  $check.windowRecovered = Times 'window_recovered'
  $check.recoveryPaused = Times 'recovery_paused'
  if ($check.windowRecovered -lt 1) { $failures += 'Ending the bar''s process was not reported as window_recovered' }
  if ($check.recoveryPaused -ne 0) { $failures += "One ended bar paused recovery ($($check.recoveryPaused))" }
  $after = Dictate 'dictation after the bar was replaced' 120000
  $check.textAfterRecovery = $after.text
  Save-Screen 'ended-after-recovery'
  if ($after.text -notmatch 'dictation test') { $failures += "Ctrl+Win did not dictate after the bar was replaced: '$($after.text)'" }
  $check.health = @((Get-Content $healthFile -Raw | ConvertFrom-Json) | Where-Object { $_.event -in 'launch', 'shutdown', 'session-end', 'previous-session-unclean', 'renderer-replaced', 'recovery-paused' } | ForEach-Object { $_.event })
} catch {
  $failures += "$_"
  Save-Screen 'ended-failure'
} finally {
  End-Hard
  $check | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $results 'ended.json')
  Write-Host "ended: $($check | ConvertTo-Json -Compress -Depth 6)"
}
if ($failures.Count) { $failures | ForEach-Object { Write-Host "FAIL: $_" }; throw "$($failures.Count) run-end check(s) failed" }
Write-Host "PASS: after a clean run nothing was reported; after Yap was ended hard the next start reported ended_unexpectedly once; Windows ending the session ($($check.sessionEndWindows) windows) was recorded and not counted; the bar's process ended ($($check.renderersEnded) renderers) was reported as window_recovered ($($check.windowRecovered)) and Ctrl+Win then typed '$($check.textAfterRecovery)'."
