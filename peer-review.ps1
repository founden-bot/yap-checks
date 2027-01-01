$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot 'results')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Mouse {
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int command);
  public static void Move(int x, int y) { SetCursorPos(x - 4, y); System.Threading.Thread.Sleep(120); SetCursorPos(x, y); System.Threading.Thread.Sleep(900); }
  public static void Click(int x, int y) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(200);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(60); mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }
}
'@
$AE = [System.Windows.Automation.AutomationElement]; $TS = [System.Windows.Automation.TreeScope]; $CT = [System.Windows.Automation.ControlType]
$report = [ordered]@{ startedAt = (Get-Date).ToUniversalTime().ToString('o') }
function Say([string]$text) { Write-Host "$((Get-Date).ToUniversalTime().ToString('HH:mm:ss')) $text" }
function Windows-Of([string[]]$names) {
  $ids = @(Get-Process $names -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  @($AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition) | Where-Object { $ids -contains $_.Current.ProcessId })
}
function Of-Type($root, $type) { @($root.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $type)))) }
$appData = Join-Path $env:APPDATA 'Yap'; $stepsFile = Join-Path $appData 'app-steps.json'; $tryFile = Join-Path $appData 'try.json'
function Steps { try { (Get-Content $stepsFile -Raw | ConvertFrom-Json).steps } catch { $null } }
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class Keys2 {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint kind);
  static void Key(int vk, bool down) { bool far = (vk >= 0x21 && vk <= 0x2E) || vk == 0x5B || vk == 0x5C || vk == 0xA3 || vk == 0xA5; keybd_event((byte)vk, (byte)MapVirtualKey((uint)vk, 0), (far ? 1u : 0u) | (down ? 0u : 2u), UIntPtr.Zero); Thread.Sleep(60); }
  public static void Press(int[] held, int[] keys, int ms, bool firstOutFirst) {
    foreach (var h in held) Key(h, true); foreach (var k in keys) Key(k, true); Thread.Sleep(ms);
    for (int i = keys.Length - 1; i >= 0; i--) Key(keys[i], false);
    if (firstOutFirst) foreach (var h in held) Key(h, false); else for (int i = held.Length - 1; i >= 0; i--) Key(held[i], false);
  }
}
'@
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Test only on a fresh hosted machine' }
$release = Get-Content .\app.json -Raw | ConvertFrom-Json
curl.exe -fsSL $release.url -o .\yap-setup.exe
$file = Get-Item .\yap-setup.exe
if ((Get-FileHash $file.FullName).Hash.ToLower() -ne $release.sha256) { throw 'Wrong installer' }
New-Item -Force 'HKLM:\SOFTWARE\Policies\Microsoft\Edge' | Out-Null
Set-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Edge' HideFirstRunExperience 1 -Type DWord
  # 2. The install. The test mark keeps the app silent until it has been told to name itself a test machine.
  $mark = Join-Path $env:ProgramData 'Yap\test-machine'
  New-Item -ItemType Directory -Force (Split-Path $mark) | Out-Null; Set-Content $mark 'live path run'
  Unblock-File $file.FullName
  $setup = Start-Process $file.FullName -ArgumentList '/S' -Wait -PassThru
  $exe = $null; $until = (Get-Date).AddSeconds(90)
  while (-not $exe -and (Get-Date) -lt $until) { $exe = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'Yap.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName; if (-not $exe) { Start-Sleep -Seconds 2 } }
  if (-not $exe) { throw 'The installer left no Yap.exe' }
  Start-Sleep -Seconds 5; Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 2
  Remove-Item $appData -Recurse -Force -ErrorAction SilentlyContinue
  # 3. First start and the first dictation.
  $wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
  Start-Process $exe -ArgumentList '--force-renderer-accessibility', '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
  $opened = Get-Date; $until = $opened.AddMinutes(10)
  Start-Sleep -Seconds 8
  while ((Get-Date) -lt $until -and -not (Steps).speech_ready) { Start-Sleep -Seconds 2 }
  if (-not (Steps).speech_ready) { throw "The speech model was not ready in 10 minutes (steps: $((Steps).PSObject.Properties.Name -join ', '))" }
  $report.modelReadySeconds = [int]((Get-Date) - $opened).TotalSeconds; Say "speech model ready $($report.modelReadySeconds) s after the first start"
  Start-Sleep -Seconds 3
$browser = (Get-Item 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe').FullName
$programs = @($browser) + @(Get-ChildItem (Split-Path $exe) -Filter '*.exe' -Recurse | ForEach-Object { $_.FullName })
if (-not ($programs -contains $exe)) { throw 'App path missing' }
foreach ($program in $programs) {
  New-NetFirewallRule -DisplayName 'Private worksheet offline test' -Direction Outbound -Program $program -Action Block -Enabled True -Profile Any | Out-Null
}
if ((Get-NetFirewallProfile | Where-Object { -not $_.Enabled })) { throw 'Firewall is not enabled on all profiles' }
Say "Outbound blocked for Edge and all $($programs.Length - 1) app executables."
$doc = ([uri](Resolve-Path .\peer-review.html).Path).AbsoluteUri
Start-Process $browser -ArgumentList '--no-first-run','--disable-sync','--mute-audio','--force-renderer-accessibility','--start-maximized',$doc
function Find-EdgeElement([string]$id, $type) {
  $end = (Get-Date).AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 600
    foreach ($w in Windows-Of 'msedge') {
      $target = Of-Type $w $type | Where-Object { $_.Current.AutomationId -eq $id } | Select-Object -First 1
      if ($target) { return $target }
    }
  } while ((Get-Date) -lt $end)
  foreach ($w in Windows-Of 'msedge') { Say "Window: $($w.Current.Name)"; Of-Type $w $type | ForEach-Object { Say "$($_.Current.AutomationId) $($_.Current.Name)" } }
  throw "No $id"
}
function Speak-Into([string]$id) {
  $field = Find-EdgeElement $id $CT::Edit
  $field.SetFocus()
  Start-Sleep -Milliseconds 800
  $pattern = $field.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  if ($pattern.Current.Value) { throw 'Not blank' }
  if (-not $field.Current.HasKeyboardFocus) { throw 'No focus' }
  [Keys2]::Press(@(0xA2,0x5B),@(),9000,$false)
  $end = (Get-Date).AddSeconds(140)
  do {
    Start-Sleep -Milliseconds 700
    $value = $pattern.Current.Value
  } while (-not $value -and (Get-Date) -lt $end)
  Start-Sleep -Seconds 2
  $value = $pattern.Current.Value
  Say "$id received: $value"
  if ($value -notmatch 'dictation test') { throw "No completed dictation in $id" }
  return $value
}
$reportText = Speak-Into 'report'
[System.Windows.Forms.SendKeys]::SendWait(' AUTHOR')
Start-Sleep -Milliseconds 800
$toggle = Find-EdgeElement 'editor' $CT::Button
$toggle.SetFocus()
Start-Sleep -Milliseconds 500
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
Start-Sleep -Milliseconds 500
$editorText = Speak-Into 'note'
$toggle = Find-EdgeElement 'authors' $CT::Button
$toggle.SetFocus()
Start-Sleep -Milliseconds 500
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
Start-Sleep -Milliseconds 500
$again = Find-EdgeElement 'report' $CT::Edit
$value = $again.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
if (-not $value.Contains('AUTHOR') -or $editorText.Contains('AUTHOR')) { throw 'Draft separation failed' }
Say "PASS Windows $($release.version) typed into both local file fields with Edge and app outbound blocked. Author draft remained distinct."
