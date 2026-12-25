# Windows install-and-launch check for the built NSIS installer (CI or any Windows PC).
# Installs silently for the current user, starts Yap, confirms the hotkey helper is
# running, opens the main window, and saves desktop screenshots and the app's
# health log to ci-results\ for review.
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Save-Screen([string]$name) {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $bitmap.Save((Join-Path $results "$name.png"))
  $graphics.Dispose(); $bitmap.Dispose()
}

$installer = Get-ChildItem (Join-Path $PSScriptRoot '..\dist-win') -Filter 'Yap-*-win-x64.exe' | Select-Object -First 1
if (-not $installer) { throw 'No x64 installer in dist-win' }
$setup = Start-Process $installer.FullName -ArgumentList '/S' -Wait -PassThru
Write-Host "Installer $($installer.Name) exited with $($setup.ExitCode)"
# Find the app wherever the per-user installer put it; give it time to finish.
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$deadline = (Get-Date).AddSeconds(90)
do {
  $exe = Get-ChildItem -Path $programs -Filter 'Yap.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
  if (-not $exe) { Start-Sleep -Seconds 2 }
} while (-not $exe -and (Get-Date) -lt $deadline)
if (-not $exe) {
  Get-ChildItem $programs -ErrorAction SilentlyContinue | Format-Table Name, LastWriteTime | Out-String | Write-Host
  Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object DisplayName -like '*Yap*' | Format-List DisplayName, InstallLocation, UninstallString | Out-String | Write-Host
  throw 'Yap.exe was not installed under LOCALAPPDATA\Programs'
}
$appDir = Split-Path $exe
Write-Host "Installed: $exe"
foreach ($helper in 'hotkeys.exe', 'input.exe', 'speech.exe', 'sherpa-onnx-c-api.dll', 'onnxruntime.dll') {
  $path = Join-Path $appDir "resources\app\native\bin\win32-x64\$helper"
  if (-not (Test-Path $path)) { throw "Missing $helper in the installed app" }
}
if (Test-Path (Join-Path $appDir 'resources\app\native\bin\win32-arm64')) { throw 'The x64 installer carries arm64 helpers' }

$stepsFile = Join-Path $env:APPDATA 'Yap\app-steps.json'
function Read-Steps { if (Test-Path $stepsFile) { try { return (Get-Content $stepsFile -Raw | ConvertFrom-Json).steps } catch { } } return $null }
function Wait-Step([string]$step, [int]$minutes) {
  $until = (Get-Date).AddMinutes($minutes)
  while ((Get-Date) -lt $until) { $steps = Read-Steps; if ($steps -and $steps.$step) { return $true }; Start-Sleep -Seconds 3 }
  return $false
}

# The speech model prepares by itself from launch, with nobody at the window, until it works; a speech engine that ends
# while loading it says why, in the setup report and on screen (Nov 9 2026: Windows installs started the model and never
# got it, with nothing reported). A stand-in engine that quits at once (where.exe, as an antivirus ending speech.exe
# would) must leave speech_failed_stopped; then, with the real engine back, the next launch gets the model by itself.
Get-Process Yap -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
foreach ($kept in 'app-steps.json', 'speech-setup.json') { Remove-Item (Join-Path $env:APPDATA "Yap\$kept") -Force -ErrorAction SilentlyContinue }
$engine = Join-Path $appDir 'resources\app\native\bin\win32-x64\speech.exe'
Rename-Item $engine 'speech.exe.real'
Copy-Item (Join-Path $env:SystemRoot 'System32\where.exe') $engine
try {
  Start-Process $exe | Out-Null
  if (-not (Wait-Step 'speech_failed_stopped' 10)) { Save-Screen 'speech-stopped-failure'; throw "An engine that ended while loading was not reported (steps: $((Read-Steps).PSObject.Properties.Name -join ', '))" }
  # The window says why (setup's speech step, apps/shared/data/windows-setup.json failures.stopped).
  Start-Process $exe | Out-Null
  Start-Sleep -Seconds 6
  Save-Screen 'speech-stopped'
  Write-Host 'PASS: the model prepared by itself at launch, and an engine that ended while loading it was reported as stopped.'
} finally {
  Get-Process Yap, speech, where -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  Remove-Item $engine -Force
  Rename-Item (Join-Path (Split-Path $engine) 'speech.exe.real') 'speech.exe'
}

# A per-user install may start the app itself; begin from a clean launch.
Get-Process Yap -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
Start-Process $exe | Out-Null
$deadline = (Get-Date).AddSeconds(45)
while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
Get-Process | Where-Object { $_.ProcessName -in 'Yap', 'hotkeys' } | Select-Object ProcessName, Id | Format-Table | Out-String | Write-Host
if (-not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Save-Screen 'failure'; throw 'The hotkey helper did not start within 45 seconds' }
Start-Sleep -Seconds 5
Save-Screen 'after-launch'

# A second launch opens the main window in the running instance.
Start-Process $exe | Out-Null
Start-Sleep -Seconds 6
Save-Screen 'main-window'
$health = Join-Path $env:APPDATA 'Yap\health'
if (Test-Path $health) { Copy-Item -Recurse $health $results }
if (@(Get-Process Yap -ErrorAction SilentlyContinue).Count -lt 1) { throw 'Yap exited after launch' }
# The model that failed in the last run is prepared again by this launch, by itself, until it works.
if (-not (Wait-Step 'speech_ready' 10)) { Save-Screen 'speech-ready-failure'; throw "The speech model did not get ready by itself after a failed run (steps: $((Read-Steps).PSObject.Properties.Name -join ', '))" }
Write-Host 'PASS: after a failed run, the next launch got the speech model ready by itself.'
# The setup report (app-steps.cjs) keeps what this install reached in its own data, sent or not. This runner sets
# YAP_APP_STEPS=off, so nothing may have been sent to the website.
if (-not (Test-Path $stepsFile)) { throw 'The app kept no setup steps' }
$kept = Get-Content $stepsFile -Raw | ConvertFrom-Json
if ($kept.install -notmatch '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') { throw "Unexpected install id $($kept.install)" }
if (-not $kept.steps.opened) { throw 'The first launch was not kept as opened' }
foreach ($step in $kept.steps.PSObject.Properties) { if ($step.Value.sent -ne 0) { throw "A test runner reported $($step.Name) to the website" } }
if ($kept.steps.microphone -and -not $kept.steps.typing) { throw 'Windows reaches typing together with the microphone' }
Copy-Item $stepsFile $results
Write-Host "Setup steps kept, none sent: $(($kept.steps.PSObject.Properties.Name) -join ', ')"
Write-Host 'PASS: installed for the current user, launched, hotkey helper running, main window opened.'
Get-Process Yap -ErrorAction SilentlyContinue | Stop-Process -Force
