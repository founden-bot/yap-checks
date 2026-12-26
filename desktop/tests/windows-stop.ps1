# The stop after the try, on Windows, the way a Microsoft Store install meets it on its second day (Dec 20 2026): Yap
# started at sign-in with no window (as Windows starts it), the try used up, the person holding Ctrl+Win in Notepad.
# Of 22 real Windows installs that dictated from Nov 22 to Dec 19 2026, 10 met this stop and none made an account; of
# the 7 that met the form of 0.7.88 and later, none even asked for a code, and some came back for days (one pressed the
# key 85 times and saw the form 7 times from Dec 5 to 19). Every install that did ask for a code made its account, so
# what is checked here is the way from the press to the email field: what the bar says, whether the Yap window is in
# front or behind, whether the bar's own button brings it forward, and whether the email field takes typing there.
# Nothing is sent: the address typed is never submitted. Run after tests\windows-smoke.ps1 (Yap installed).
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results\stop')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class YapStop {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  public static string Foreground() {
    IntPtr h = GetForegroundWindow(); uint pid; GetWindowThreadProcessId(h, out pid);
    var s = new StringBuilder(256); GetWindowText(h, s, 256);
    string name = ""; try { name = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch (Exception) {}
    return name + ": " + s.ToString();
  }
  public static long ForegroundHandle() { return GetForegroundWindow().ToInt64(); }
  public static void Click(int x, int y) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(150);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(60); mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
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
$UIA = [System.Windows.Automation.AutomationElement]
$Tree = [System.Windows.Automation.TreeScope]
function Yap-Windows {
  $ids = @(Get-Process Yap -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  $cond = New-Object System.Windows.Automation.PropertyCondition($UIA::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
  @($UIA::RootElement.FindAll($Tree::Children, $cond) | Where-Object { $ids -contains $_.Current.ProcessId })
}
function Find-Named($root, [string]$name) {
  $cond = New-Object System.Windows.Automation.PropertyCondition($UIA::NameProperty, $name)
  $root.FindFirst($Tree::Descendants, $cond)
}

$exe = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'Yap.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
if (-not $exe) { throw 'Install Yap first (tests\windows-smoke.ps1).' }
$config = Join-Path (Split-Path $exe) 'resources\app\license-config.json'
$license = Get-Content $config -Raw | ConvertFrom-Json
$wasLaunched = $license.launched
$license.launched = $true
[IO.File]::WriteAllText($config, ($license | ConvertTo-Json -Depth 5))
$yapData = Join-Path $env:APPDATA 'Yap'
$tryFile = Join-Path $yapData 'try.json'
$firstAt = [DateTimeOffset]::UtcNow.AddHours(-3).ToUnixTimeMilliseconds()
$usedMs = [int]$license.tryMinutes * 60000 + 30000
Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
$hadTry = Test-Path $tryFile
if ($hadTry) { Copy-Item $tryFile "$tryFile.before-stop" -Force; Copy-Item $tryFile "$tryFile.kept" -Force }
[IO.File]::WriteAllText($tryFile, "{`"usedMs`":$usedMs,`"closed`":false,`"firstAt`":$firstAt}")
Write-Host "Try used up: $usedMs ms of $($license.tryMinutes) minutes, first dictation 3 hours ago."
$check = [ordered]@{}
$failures = @()
try {
  $wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
  # As Windows starts it at sign-in: no window, only the bar's place and the tray.
  Start-Process $exe -ArgumentList '--opened-at-login', '--force-renderer-accessibility', '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
  if (-not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Save-Screen 'stop-failure'; throw 'The hotkey helper did not start for the stop check' }
  Start-Sleep -Seconds 15
  $check.windowsAtStart = @(Yap-Windows | ForEach-Object { $_.Current.Name })
  $driver = Join-Path $PSScriptRoot 'windows-desktop.ps1'
  # The press: Ctrl+Win held 3 s over Notepad, then 5 s to see what follows. The driver photographs the screen during
  # the hold (listening.png) and 5 s after the release (typed.png), with Notepad still open.
  $output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver -Scenario dictate -HoldMs 3000 -WaitMs 5000 -ShotDir $results 2>&1 | Out-String
  $line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
  if (-not $line) { Write-Host $output; throw 'The desktop driver gave no result for the press at the stop' }
  $press = $line.Substring(7) | ConvertFrom-Json
  $check.press = $press
  if ($press.error) { throw $press.error }
  if ($press.text) { throw "Dictation went on after the try was used up: '$($press.text)'" }
  $check.foregroundAfterPress = $press.foreground
  $check.windowsAfterPress = @(Yap-Windows | ForEach-Object { $_.Current.Name })
  Save-Screen 'stop-after-press'
  # What the bar says, read from the bar itself. Windows names both of Yap's windows "Yap": the bar is the one that
  # holds the Create account button, the Yap window the one that holds the email field.
  $button = $null; $bar = $null
  foreach ($w in Yap-Windows) { $found = Find-Named $w 'Create account'; if ($found -and $found.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button) { $button = $found; $bar = $w; break } }
  if (-not $button) { Save-Screen 'stop-no-button'; throw 'The bar does not offer Create account at the stop' }
  $check.barTitle = [bool](Find-Named $bar 'Create your free account')
  $emailCondition = New-Object System.Windows.Automation.PropertyCondition($UIA::AutomationIdProperty, 'signup-email')
  $window = Yap-Windows | Where-Object { $_.FindFirst($Tree::Descendants, $emailCondition) } | Select-Object -First 1
  $check.windowBehind = [bool]$window -and ([YapStop]::ForegroundHandle() -ne [long]$window.Current.NativeWindowHandle)
  $rect = $button.Current.BoundingRectangle
  $check.buttonRect = "$([int]$rect.X),$([int]$rect.Y) $([int]$rect.Width)x$([int]$rect.Height)"
  # The person clicks the bar's button with the mouse.
  [YapStop]::Click([int]($rect.X + $rect.Width / 2), [int]($rect.Y + $rect.Height / 2))
  Start-Sleep -Seconds 3
  $check.foregroundAfterClick = [YapStop]::Foreground()
  Save-Screen 'stop-after-click'
  $focused = $UIA::FocusedElement
  $check.focused = "$($focused.Current.ControlType.ProgrammaticName) '$($focused.Current.Name)' id=$($focused.Current.AutomationId)"
  if (-not $window) { $window = Yap-Windows | Where-Object { $_.FindFirst($Tree::Descendants, $emailCondition) } | Select-Object -First 1 }
  if (-not $window) { throw 'The Yap window with the email field did not open' }
  $check.windowInFront = [YapStop]::ForegroundHandle() -eq [long]$window.Current.NativeWindowHandle
  $email = $window.FindFirst($Tree::Descendants, $emailCondition)
  $check.emailFieldShown = [bool]$email -and -not $email.Current.IsOffscreen
  $check.signupTitle = @('Create your free account', 'Keep dictating on this PC', 'Welcome to Yap') | Where-Object { Find-Named $window $_ }
  # The person types an address; nothing is submitted.
  [System.Windows.Forms.SendKeys]::SendWait('stop-check@example.com')
  Start-Sleep -Seconds 1
  $typed = if ($email) { try { $email.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { '' } } else { '' }
  $check.typed = $typed
  Save-Screen 'stop-email-typed'
} catch { $failures += "stop: $($_.Exception.Message)" } finally {
  $check | ConvertTo-Json -Depth 4 -Compress | Set-Content (Join-Path $results 'stop.json')
  Write-Host "stop: $($check | ConvertTo-Json -Depth 4 -Compress)"
  Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 1
  Remove-Item $tryFile -Force -ErrorAction SilentlyContinue
  if ($hadTry) { Move-Item "$tryFile.before-stop" $tryFile -Force }
  $license.launched = $wasLaunched
  [IO.File]::WriteAllText($config, ($license | ConvertTo-Json -Depth 5))
}
if (-not $check.barTitle) { $failures += 'The bar did not say Create your free account at the stop' }
if (-not $check.windowInFront) { $failures += "The bar's Create account did not bring the Yap window to the front: $($check.foregroundAfterClick)" }
if (-not $check.emailFieldShown) { $failures += 'The Yap window did not show the email field' }
if ($check.typed -ne 'stop-check@example.com') { $failures += "What was typed did not reach the email field (focused: $($check.focused); field holds '$($check.typed)')" }
if (-not $failures.Count) { Write-Host "PASS: at the stop the bar said Create your free account; after the press the front window was '$($check.foregroundAfterPress)'; the bar's Create account brought the Yap window forward ('$($check.signupTitle)') with the email field taking typing." }

# Coming back on day 3 with 30 seconds of the try used: the same installed app with the day limit (BILLING.tryDays 1,
# Microsoft Store 0.7.92 and earlier) and without it (0, the releases after Dec 20 2026). With it the press meets the
# stop; without it Ctrl+Win over Notepad dictates, and the try ends only when its 2 minutes of speech are used. From
# Nov 22 to Dec 19 2026 the day limit stopped 10 of 21 real Windows installs a day after their first dictation, 8 of
# them pressed the key again afterwards, and none made an account there.
function Day-Three([int]$tryDays) {
  $license.launched = $true; $license.tryDays = $tryDays
  [IO.File]::WriteAllText($config, ($license | ConvertTo-Json -Depth 5))
  $back = [DateTimeOffset]::UtcNow.AddHours(-50).ToUnixTimeMilliseconds()
  [IO.File]::WriteAllText($tryFile, "{`"usedMs`":30000,`"closed`":false,`"firstAt`":$back}")
  Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  Start-Process $exe -ArgumentList '--opened-at-login', '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }
  if (-not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Save-Screen "day3-$tryDays-failure"; throw "The hotkey helper did not start for day 3 (tryDays $tryDays)" }
  Start-Sleep -Seconds 15
  $wait = if ($tryDays -gt 0) { 15000 } else { 240000 }
  $output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver -Scenario dictate -HoldMs 9000 -WaitMs $wait 2>&1 | Out-String
  Save-Screen "day3-tryDays-$tryDays"
  $tryNow = Get-Content $tryFile -Raw
  Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 1
  $line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
  if (-not $line) { Write-Host $output; throw "The desktop driver gave no result on day 3 (tryDays $tryDays)" }
  $result = $line.Substring(7) | ConvertFrom-Json
  Write-Host "day 3, tryDays $($tryDays): $($line.Substring(7)) try.json $tryNow"
  if ($result.error) { throw $result.error }
  return $result
}
$wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
$driver = Join-Path $PSScriptRoot 'windows-desktop.ps1'
$keptDays = $license.tryDays
try {
  $withLimit = Day-Three 1
  $withoutLimit = Day-Three 0
} catch { $failures += "day 3: $($_.Exception.Message)" } finally {
  Remove-Item $tryFile -Force -ErrorAction SilentlyContinue
  if ($hadTry) { Copy-Item "$tryFile.kept" $tryFile -Force -ErrorAction SilentlyContinue }
  $license.launched = $wasLaunched; $license.tryDays = $keptDays
  [IO.File]::WriteAllText($config, ($license | ConvertTo-Json -Depth 5))
}
if ($withLimit.text) { $failures += "With the day limit, day 3 should meet the stop, but Notepad holds '$($withLimit.text)'" }
if ($withoutLimit.text -notmatch 'voice dictation test\. My spoken words? stay on this device') { $failures += "Without the day limit, day 3 did not dictate: '$($withoutLimit.text)'" }
if (-not ($withLimit.text) -and $withoutLimit.text -match 'voice dictation test') { Write-Host "PASS: on day 3 with 30 s of the try used, the day limit (0.7.92) met the stop and Notepad stayed empty; without it (next release) Ctrl+Win typed '$($withoutLimit.text.Trim())'." }
if ($failures.Count) { $failures | ForEach-Object { Write-Host "FAIL: $_" }; throw "$($failures.Count) stop check(s) failed" }
