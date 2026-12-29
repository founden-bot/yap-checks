# Choosing a dictation key in the whole app, by hand: setup's key step and Settings, real key presses by their place on the
# keyboard, what the panel then says, what is saved, whether the app hears it when asked to check, and whether it dictates.
# The hands and eyes are those of .attachments/live-path/run/live-path.ps1 (everything above its first step).
param([string]$Exe)
$text = (Get-Content (Join-Path $PSScriptRoot 'live-path.ps1') -Raw).Replace('$PSScriptRoot', "'$PSScriptRoot'")
. ([scriptblock]::Create($text.Substring(0, $text.IndexOf('$failures = @()'))))
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class Hands {
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public MI m; [FieldOffset(0)] public KI k; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public U u; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);
  static void Key(int scan, bool down) { var i = new INPUT[1]; i[0].type = 1; i[0].u.k.wScan = (ushort)(scan & 0xFF); i[0].u.k.dwFlags = 8u | (scan > 0xFF ? 1u : 0u) | (down ? 0u : 2u); SendInput(1, i, Marshal.SizeOf(typeof(INPUT))); Thread.Sleep(50); }
  public static void Press(int[] keys, int ms, bool firstOutFirst) {
    foreach (var k in keys) Key(k, true); Thread.Sleep(ms);
    if (firstOutFirst) foreach (var k in keys) Key(k, false); else for (int i = keys.Length - 1; i >= 0; i--) Key(keys[i], false);
  }
}
'@
$prefs = Join-Path $appData 'overlay-preferences.json'; $events = Join-Path $appData 'health\events.json'; $script:bad = 0; $rows = New-Object System.Collections.ArrayList
function Key-Now { try { $v = (Get-Content $prefs -Raw | ConvertFrom-Json).shortcut; if ($v) { $v } else { 'as installed' } } catch { 'as installed' } }
function Stops { try { ([regex]::Matches([IO.File]::ReadAllText($events), '"input-stop"')).Count } catch { 0 } }
# Every word and button the panel shows: what stands in the window between two texts that are always there.
function Panel([string]$from, [string]$to) {
  $any = New-Object System.Windows.Automation.OrCondition((New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Text)), (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Button)))
  $all = @(); foreach ($w in Windows-Of 'Yap') { $all = @($w.FindAll($TS::Descendants, $any) | ForEach-Object { $_.Current.Name } | Where-Object { $_ }); if ($all -like "$from*") { break } }
  $on = $false; $out = @(); foreach ($n in $all) { if ($n -like "$to*") { $on = $false }; if ($on -and $out[-1] -ne $n) { $out += $n }; if ($n -like "$from*") { $on = $true } }
  return ($out -join ' | ')
}
function In-Settings { Panel 'Press it while you hold the dictation key' 'Check my key' }
function In-Setup { Panel 'Hold this key when you want to talk' 'Speech model' }
function Button([string]$name) { foreach ($w in Windows-Of 'Yap') { $b = Of-Type $w $CT::Button | Where-Object { $_.Current.Name -eq $name -and $_.Current.BoundingRectangle.Width -gt 0 } | Select-Object -First 1; if ($b) { return $b } } }
function Settled([scriptblock]$look, [string]$until = '', [int]$seconds = 6) { $end = (Get-Date).AddSeconds($seconds); do { Start-Sleep -Milliseconds 250; $t = & $look } while ((Get-Date) -lt $end -and ($t -match 'Checking|One moment' -or ($until -and $t -notmatch $until))); return $t }
function Verdict([string]$name, [bool]$ok, [string]$detail) { if (-not $ok) { $script:bad++; Shot "failed-$($script:bad)" }; Say "$(if ($ok) { 'PASS' } else { 'FAIL' }) $name | $detail" }
# $saved: the value it must be saved as, or '' when it must be refused with words that match $words.
function Choose([string]$name, [int[]]$keys, [string]$saved, [string]$words = '', [bool]$first = $false) {
  $reset = By-Id 'shortcut-reset' 3; Click-On $reset; $null = Settled ${function:In-Settings} 'Press it once|It works'; $skip = Button 'Skip'; if (-not $skip) { $skip = Button 'Cancel' }; if ($skip) { Click-On $skip }; Start-Sleep -Milliseconds 300
  $was = Key-Now; Click-On (By-Id 'shortcut-record' 4); $null = Settled ${function:In-Settings} 'Press the key or keys' 40 # a dictation still being written on this slow machine: the panel says so and goes on by itself
  [Hands]::Press($keys, 100, $first); $says = Settled ${function:In-Settings} $(if ($saved) { 'Press it once' } else { $words }) 4; $now = Key-Now
  if (-not $saved) {
    Verdict $name ($says -match $words -and $now -eq $was) "saved: $(if ($now -eq $was) { '-' } else { $now }) | says: $says"
    $c = Button 'Cancel'; if ($c) { Click-On $c }; Start-Sleep -Milliseconds 300; [void]$rows.Add([pscustomobject]@{ pressed = $name; saved = '-'; heard = '-'; dictates = '-'; says = $says }); return
  }
  [Hands]::Press($keys, 100, $first); $proof = Settled ${function:In-Settings} 'It works' 4; $done = Button 'Done'; if ($done) { Click-On $done }; Start-Sleep -Milliseconds 300
  $before = Stops; [Hands]::Press($keys, 1300, $first); $end = (Get-Date).AddSeconds(6); while ((Stops) -le $before -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 200 }; $works = (Stops) -gt $before; Start-Sleep -Milliseconds 1500
  Verdict $name ($now -eq $saved -and $proof -match 'It works' -and $works) "saved: $now | heard: $($proof -match 'It works') | dictates: $works | says: $says"
  [void]$rows.Add([pscustomobject]@{ pressed = $name; saved = $now; heard = ($proof -match 'It works'); dictates = $works; says = $says })
}
$CTRL = 0x1D; $ALT = 0x38; $SHIFT = 0x2A; $WIN = 0x15B; $CORNER = 0x29; $Z = 0x2C; $K = 0x25; $J = 0x24
try {
  $mark = Join-Path $env:ProgramData 'Yap\test-machine'; New-Item -ItemType Directory -Force (Split-Path $mark) | Out-Null; Set-Content $mark 'key choice run'
  # This machine has its microphone switched off, and setup asks for that before anything else.
  foreach ($hive in 'HKLM:', 'HKCU:') { foreach ($at in '', '\NonPackaged') { $c = "$hive\SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone$at"; New-Item -Force $c -ErrorAction SilentlyContinue | Out-Null; Set-ItemProperty $c Value Allow -ErrorAction SilentlyContinue } }
  $wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
  Start-Process (Resolve-Path $Exe).Path -ArgumentList '--force-renderer-accessibility', '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null
  # Setup: the key has a step of its own and says that it can be changed.
  $end = (Get-Date).AddSeconds(90); do { Start-Sleep -Seconds 1; $step = Button 'Choose other keys' } while (-not $step -and (Get-Date) -lt $end)
  Shot '1-setup'; $setup = In-Setup; Verdict 'setup asks for the key and offers another' ([bool]$step) $setup
  if ($step) {
    Click-On $step; $null = Settled ${function:In-Setup} 'Press the key or keys'; [Hands]::Press(@(0x1E), 80, $false); $no = Settled ${function:In-Setup} 'you type with'; Shot '2-setup-refused'
    Verdict 'setup refuses a letter alone, with what to do instead' ($no -match 'is a key you type with') $no
    [Hands]::Press(@($CORNER, $Z), 100, $false); $yes = Settled ${function:In-Setup} 'Press it once'; Shot '3-setup-saved'; $now = Key-Now; [Hands]::Press(@($CORNER, $Z), 100, $false); Start-Sleep -Seconds 1; Shot '4-setup-next'
    Verdict 'in setup, the key left of 1 with Z is saved at the next try' ($now -eq 'Backquote+Z') "saved: $now | says: $yes"
  }
  Click-On (Button 'Settings'); Start-Sleep -Seconds 1
  Choose 'the key left of 1' @($CORNER) 'Backquote'
  Choose 'the key left of 1 with Z' @($CORNER, $Z) 'Backquote+Z'
  Choose 'the key left of 1 with Z, Z a moment earlier' @($Z, $CORNER) 'Backquote+Z'
  Choose 'Ctrl + the key left of 1' @($CTRL, $CORNER) 'Control+Backquote'
  Choose 'Alt + the key left of 1' @($ALT, $CORNER) 'Alt+Backquote'
  Choose 'Ctrl + K' @($CTRL, $K) 'Control+K'
  Choose 'Ctrl + Alt' @($CTRL, $ALT) 'Control+Alt'
  Choose 'Ctrl + Alt + K, Ctrl let go first' @($CTRL, $ALT, $K) 'Control+Alt+K' '' $true
  Choose 'Ctrl + Shift + minus' @($CTRL, $SHIFT, 0x0C) 'Control+Shift+Minus'
  Choose 'Ctrl + comma' @($CTRL, 0x33) 'Control+Comma'
  Choose 'F5' @(0x3F) 'F5'
  Choose 'F13' @(0x64) 'F13'
  Choose 'Ctrl + F9' @($CTRL, 0x43) 'Control+F9'
  Choose 'Right Alt alone' @(0x138) 'Alt'
  Choose 'Ctrl + Page Down' @($CTRL, 0x151) 'Control+PageDown'
  Choose 'Num 5 with Ctrl' @($CTRL, 0x4C) 'Control+Keypad5'
  [Hands]::Press(@(0x45), 50, $false); Choose 'Num 5 with Ctrl, Num Lock the other way' @($CTRL, 0x4C) 'Control+Keypad5'; [Hands]::Press(@(0x45), 50, $false)
  Choose 'a letter alone' @($K) '' 'is a key you type with'
  Choose 'two letters' @($J, $K) '' 'while you type'
  Choose 'Caps Lock' @(0x3A) '' 'Caps Lock can'
  Choose 'Ctrl + C' @($CTRL, 0x2E) '' 'copies everywhere'
  Choose 'Win + Space' @($WIN, 0x39) '' 'hands-free key|Windows uses'
  Choose 'Win + Shift + S' @($WIN, $SHIFT, 0x1F) '' 'Windows uses'
  $owner = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', "Add-Type -Namespace N -Name K -MemberDefinition '[DllImport(\`"user32.dll\`")] public static extern bool RegisterHotKey(IntPtr h, int id, uint m, uint vk);'; [N.K]::RegisterHotKey([IntPtr]::Zero, 1, 3, 0x4A); Start-Sleep 120"
  Start-Sleep -Seconds 5; Choose 'Ctrl + Alt + J, registered by another app' @($CTRL, $ALT, $J) '' 'Another app uses'
  # The notice stands, the other app lets go: Yap takes the keys by itself.
  Click-On (By-Id 'shortcut-record' 4); $null = Settled ${function:In-Settings} 'Press the key or keys'; [Hands]::Press(@($CTRL, $ALT, $J), 100, $false); $t = Settled ${function:In-Settings} 'Another app uses'; Shot '5-taken'
  Stop-Process -Id $owner.Id -Force; $t2 = Settled ${function:In-Settings} 'Press it once' 8; Shot '6-freed'; Verdict 'once the other app lets go, Yap takes them by itself' ($t -match 'Another app uses' -and (Key-Now) -eq 'Control+Alt+J') "saved: $(Key-Now) | says: $t2"
} catch { Say "FAIL: $_ $($_.ScriptStackTrace)"; Shot 'x-failure'; $script:bad++ }
$rows | Export-Csv -NoTypeInformation (Join-Path $results 'keys.csv'); Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
Say $(if ($script:bad) { "$($script:bad) FAILED" } else { 'ALL PASS' }); exit [int]($script:bad -gt 0)
