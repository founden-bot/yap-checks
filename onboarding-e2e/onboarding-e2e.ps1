# End-to-end silent-fixture verification on Windows:
# 1. Fresh install: fast speech startup (no 21s race), no false key_unheard spam, onboarding key step,
#    refused keys, custom key (Backquote+Z), inline early-release feedback, first dictation in Setup,
#    and first dictation IN NOTEPAD (the real application where they work).
# 2. Returning user A: legacy saved key (Control+Alt+K) + completed history preserved, Setup collapsed, Settings
#    taken-key auto-claim + change to Backquote alone -> real dictation IN NOTEPAD.
# 3. Returning user B: interrupted first recording (audio-saved, firstDictationDone=false) -> Setup opens
#    with "Your first recording is saved" + Retry recording -> recovers transcript -> dictates IN NOTEPAD.
param([string]$Exe)
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot 'results')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class WinE2E {
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public MI m; [FieldOffset(0)] public KI k; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public U u; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);

  public static void Click(int x, int y) {
    SetCursorPos(x, y); Thread.Sleep(180);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(60); mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }
  static void Key(int scan, bool down) {
    var i = new INPUT[1]; i[0].type = 1; i[0].u.k.wScan = (ushort)(scan & 0xFF);
    i[0].u.k.dwFlags = 8u | (scan > 0xFF ? 1u : 0u) | (down ? 0u : 2u);
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT))); Thread.Sleep(50);
  }
  public static void Press(int[] keys, int ms) {
    foreach (var k in keys) Key(k, true); Thread.Sleep(ms);
    for (int i = keys.Length - 1; i >= 0; i--) Key(keys[i], false);
  }
  public static bool TakeForeground(IntPtr w) {
    SetForegroundWindow(w); Thread.Sleep(150);
    if (GetForegroundWindow() == w) return true;
    uint pid; uint cur = GetWindowThreadProcessId(GetForegroundWindow(), out pid), self = GetCurrentThreadId();
    AttachThreadInput(self, cur, true); BringWindowToTop(w); SetForegroundWindow(w); AttachThreadInput(self, cur, false);
    Thread.Sleep(250); return GetForegroundWindow() == w;
  }
  public static string ReadNotepad(IntPtr w) {
    string found = "";
    EnumChildWindows(w, delegate (IntPtr h, IntPtr l) {
      var c = new StringBuilder(256); GetClassName(h, c, 256); var name = c.ToString();
      if (name == "Edit" || name.StartsWith("RichEdit")) {
        int n = (int)SendMessage(h, 0x000E, IntPtr.Zero, IntPtr.Zero);
        var t = new StringBuilder(n + 1); SendMessage(h, 0x000D, (IntPtr)(n + 1), t); found = t.ToString(); return false;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@

$AE = [System.Windows.Automation.AutomationElement]; $TS = [System.Windows.Automation.TreeScope]; $CT = [System.Windows.Automation.ControlType]
$appData = Join-Path $env:APPDATA 'Yap'; $stepsFile = Join-Path $appData 'app-steps.json'; $prefs = Join-Path $appData 'overlay-preferences.json'
$wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
$exePath = (Resolve-Path $Exe).Path
$script:bad = 0; $report = New-Object System.Collections.ArrayList

function Say([string]$t) { Write-Host "$((Get-Date).ToUniversalTime().ToString('HH:mm:ss')) $t" }
function Shot([string]$name) {
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $m = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($m)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $m.Save((Join-Path $results "$name.png")); $g.Dispose(); $m.Dispose()
}
function Verdict([string]$name, [bool]$ok, [string]$detail) {
  if (-not $ok) { $script:bad++; Shot "failed-$($script:bad)" }
  Say "$(if ($ok) { 'PASS' } else { 'FAIL' }) $name | $detail"
  [void]$report.Add([pscustomobject]@{ status = $(if ($ok) { 'PASS' } else { 'FAIL' }); check = $name; detail = $detail })
}
function Windows-Of([string[]]$names) {
  $ids = @(Get-Process $names -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  @($AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition) | Where-Object { $ids -contains $_.Current.ProcessId })
}
function Of-Type($root, $type) { @($root.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $type)))) }
function Click-On($el) {
  try { $el.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView(); Start-Sleep -Milliseconds 400 } catch {}
  $r = $el.Current.BoundingRectangle; [WinE2E]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
}
function Button([string]$name) {
  foreach ($w in Windows-Of 'Yap') {
    $b = Of-Type $w $CT::Button | Where-Object { $_.Current.Name -eq $name -and $_.Current.BoundingRectangle.Width -gt 0 } | Select-Object -First 1
    if ($b) { return $b }
  }
}
function By-Id([string]$id, [int]$seconds = 10) {
  $until = (Get-Date).AddSeconds($seconds); $cond = New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, $id)
  do { foreach ($w in Windows-Of 'Yap') { $f = $w.FindFirst($TS::Descendants, $cond); if ($f -and $f.Current.BoundingRectangle.Width -gt 0) { return $f } }; Start-Sleep -Milliseconds 300 } while ((Get-Date) -lt $until)
}
function All-Texts {
  $any = New-Object System.Windows.Automation.OrCondition((New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Text)), (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Button)))
  $out = @()
  foreach ($w in Windows-Of 'Yap') { $out += @($w.FindAll($TS::Descendants, $any) | ForEach-Object { $_.Current.Name } | Where-Object { $_ }) }
  return (($out | Select-Object -Unique) -join ' | ')
}
function Panel([string]$from, [string]$to) {
  $any = New-Object System.Windows.Automation.OrCondition((New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Text)), (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Button)))
  $all = @(); foreach ($w in Windows-Of 'Yap') { $all = @($w.FindAll($TS::Descendants, $any) | ForEach-Object { $_.Current.Name } | Where-Object { $_ }); if ($all -like "$from*") { break } }
  $on = $false; $out = @(); foreach ($n in $all) { if ($n -like "$to*") { $on = $false }; if ($on -and $out[-1] -ne $n) { $out += $n }; if ($n -like "$from*") { $on = $true } }
  return ($out -join ' | ')
}
function In-Setup { Panel 'Hold this key when you want to talk' 'Speech model' }
function In-Settings { Panel 'Press it while you hold the dictation key' 'Check my key' }
function Settled([scriptblock]$look, [string]$until = '', [int]$seconds = 8) {
  $end = (Get-Date).AddSeconds($seconds)
  do { Start-Sleep -Milliseconds 250; $t = & $look } while ((Get-Date) -lt $end -and ($t -match 'Checking|One moment' -or ($until -and $t -notmatch $until)))
  return $t
}
function Key-Now { try { $v = (Get-Content $prefs -Raw | ConvertFrom-Json).shortcut; if ($v) { $v } else { 'as installed' } } catch { 'as installed' } }
function Steps { try { (Get-Content $stepsFile -Raw | ConvertFrom-Json).steps } catch { $null } }
function Has-Step([string]$name) { $s = Steps; return [bool]($s -and $s.PSObject.Properties[$name]) }
function Stop-Yap { Get-Process Yap, hotkeys, speech, notepad -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 2 }
function Start-Yap { Start-Process $exePath -ArgumentList '--force-renderer-accessibility', '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$wav" | Out-Null }

function Dictate-Notepad([string]$label, [int[]]$keys, [int]$holdMs = 7000, [int]$waitSec = 90) {
  Get-Process notepad -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Milliseconds 500
  $np = Start-Process notepad.exe -PassThru
  $hw = [IntPtr]::Zero; $until = (Get-Date).AddSeconds(15)
  while ($hw -eq [IntPtr]::Zero -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 200; try { $np.Refresh(); $hw = $np.MainWindowHandle } catch {} }
  [void][WinE2E]::TakeForeground($hw); Start-Sleep -Milliseconds 500
  [WinE2E]::Press($keys, $holdMs)
  $end = (Get-Date).AddSeconds($waitSec); $text = ''
  while ((Get-Date) -lt $end) {
    Start-Sleep -Milliseconds 500
    $now = [WinE2E]::ReadNotepad($hw)
    if ($now -and $now.Length -gt 0 -and $now -eq $text) { break }
    $text = $now
  }
  Say "$label -> Notepad: '$text'"
  try { $np | Stop-Process -Force -ErrorAction SilentlyContinue } catch {}
  return $text
}

$CTRL = 0x1D; $ALT = 0x38; $CORNER = 0x29; $Z = 0x2C; $J = 0x24; $A = 0x1E; $C = 0x2E; $WIN = 0x15B

try {
  $mark = Join-Path $env:ProgramData 'Yap\test-machine'; New-Item -ItemType Directory -Force (Split-Path $mark) | Out-Null; Set-Content $mark 'onboarding e2e'
  foreach ($hive in 'HKLM:', 'HKCU:') { foreach ($at in '', '\NonPackaged') { $k = "$hive\SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone$at"; New-Item -Force $k -ErrorAction SilentlyContinue | Out-Null; Set-ItemProperty $k Value Allow -ErrorAction SilentlyContinue } }

  # ===========================================================================
  # PHASE 1: FRESH INSTALL -> KEY STEP -> SETUP DICTATION -> NOTEPAD
  # ===========================================================================
  Stop-Yap; Remove-Item $appData -Recurse -Force -ErrorAction SilentlyContinue
  Start-Yap
  $end = (Get-Date).AddSeconds(90); $stepBtn = $null; do { Start-Sleep -Seconds 1; $stepBtn = Button 'Choose other keys' } while (-not $stepBtn -and (Get-Date) -lt $end)
  Start-Sleep -Seconds 12; Shot '1-fresh-setup'
  Verdict 'fresh install: setup opens on Your dictation key with Choose other keys' ([bool]$stepBtn) (In-Setup)
  Verdict 'fresh install: passive reading on key step does not emit false key_unheard' (-not (Has-Step 'key_unheard')) "steps=$((Steps).PSObject.Properties.Name -join ',')"

  $end = (Get-Date).AddSeconds(40); while (-not (Has-Step 'speech_started') -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 500 }
  $delta = 999
  if ((Has-Step 'opened') -and (Has-Step 'speech_started')) {
    $t0 = [DateTimeOffset]::Parse((Steps).opened.at); $t1 = [DateTimeOffset]::Parse((Steps).speech_started.at)
    $delta = [Math]::Round(($t1 - $t0).TotalSeconds, 1)
  }
  Verdict 'fresh install: speech model starts immediately without 21s race' ($delta -lt 15) "opened->speech_started=${delta}s"

  Click-On $stepBtn; $null = Settled ${function:In-Setup} 'Press the key or keys'
  [WinE2E]::Press(@($A), 80); $no = Settled ${function:In-Setup} 'you type with'; Shot '2-refused-letter'
  Verdict 'fresh install: refuses letter alone with clear reason' ($no -match 'is a key you type with') $no

  [WinE2E]::Press(@($CTRL, $C), 80); $no2 = Settled ${function:In-Setup} 'copies everywhere'
  Verdict 'fresh install: refuses Ctrl+C with clear reason' ($no2 -match 'copies everywhere') $no2

  [WinE2E]::Press(@($CORNER, $Z), 100); $yes = Settled ${function:In-Setup} 'Press it once'; Shot '3-saved-backquote-z'
  Verdict 'fresh install: saves custom key Backquote+Z' ((Key-Now) -eq 'Backquote+Z') "saved=$(Key-Now) | $yes"
  [WinE2E]::Press(@($CORNER, $Z), 100); Start-Sleep -Seconds 2; Shot '4-proved-backquote-z'

  $end = (Get-Date).AddMinutes(8); while (-not (Has-Step 'speech_ready') -and (Get-Date) -lt $end) { Start-Sleep -Seconds 2 }
  Verdict 'fresh install: on-device speech model ready' (Has-Step 'speech_ready') "steps=$((Steps).PSObject.Properties.Name -join ',')"
  Start-Sleep -Seconds 3

  # Intentional early release in Setup -> inline recovery feedback
  [WinE2E]::Press(@($CORNER, $Z), 100); Start-Sleep -Seconds 2; Shot '5-early-release-feedback'
  $tx = All-Texts
  Verdict 'fresh install: early release in Setup shows inline recovery feedback' ($tx -match 'let go too soon|Start dictating') $tx.Substring(0, [Math]::Min(220, $tx.Length))

  # First dictation IN SETUP using Backquote+Z
  [WinE2E]::Press(@($CORNER, $Z), 7000)
  $end = (Get-Date).AddSeconds(90); while (-not (Has-Step 'first_dictation') -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 500 }
  Start-Sleep -Seconds 2; Shot '6-setup-first-dictation'
  $tx2 = All-Texts
  Verdict 'fresh install: first dictation succeeds in Setup with Backquote+Z and shows real-app prompt' ((Has-Step 'first_dictation') -and ($tx2 -match 'Now try it where you work|dictation test')) "first_dictation=$(Has-Step 'first_dictation')"

  # First dictation IN NOTEPAD (where the user actually works) using Backquote+Z!
  $npText = Dictate-Notepad 'fresh install Notepad (Backquote+Z)' @($CORNER, $Z) 7000 90
  Shot '7-notepad-backquote-z'
  Verdict 'fresh install: first real dictation lands in Notepad with Backquote+Z and records first_app_dictation' (($npText -match 'dictation test') -and (Has-Step 'first_app_dictation')) "text='$npText' first_app_dictation=$(Has-Step 'first_app_dictation')"

  # ===========================================================================
  # PHASE 2A: RETURNING USER (LEGACY KEY Control+Alt+K + COMPLETED HISTORY)
  # ===========================================================================
  Stop-Yap
  $pObj = if (Test-Path $prefs) { Get-Content $prefs -Raw | ConvertFrom-Json } else { [pscustomobject]@{} }
  $pObj | Add-Member -NotePropertyName shortcut -NotePropertyValue 'Control+Alt+K' -Force
  $pObj | ConvertTo-Json | Set-Content $prefs
  Start-Yap; Start-Sleep -Seconds 8; Shot '8-returning-legacy'
  Verdict 'returning user A: legacy saved key Control+Alt+K preserved on launch' ((Key-Now) -eq 'Control+Alt+K') "saved=$(Key-Now)"

  Click-On (Button 'Settings'); Start-Sleep -Seconds 1
  $owner = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', "Add-Type -Namespace N -Name K -MemberDefinition '[DllImport(\`"user32.dll\`")] public static extern bool RegisterHotKey(IntPtr h, int id, uint m, uint vk);'; [N.K]::RegisterHotKey([IntPtr]::Zero, 1, 3, 0x4A); Start-Sleep 90"
  Start-Sleep -Seconds 3
  Click-On (By-Id 'shortcut-record' 5); $null = Settled ${function:In-Settings} 'Press the key or keys' 15
  [WinE2E]::Press(@($CTRL, $ALT, $J), 100); $takenTxt = Settled ${function:In-Settings} 'Another app uses' 6
  Stop-Process -Id $owner.Id -Force; $freedTxt = Settled ${function:In-Settings} 'Press it once' 8
  Verdict 'returning user A: Settings detects taken key and auto-claims once freed' (($takenTxt -match 'Another app uses') -and (Key-Now) -eq 'Control+Alt+J') "saved=$(Key-Now) | $freedTxt"
  $skip = Button 'Skip'; if ($skip) { Click-On $skip; Start-Sleep -Milliseconds 400 }

  # Change to key left of 1 alone (Backquote) and dictate into Notepad
  Click-On (By-Id 'shortcut-record' 5); $null = Settled ${function:In-Settings} 'Press the key or keys' 15
  [WinE2E]::Press(@($CORNER), 100); $null = Settled ${function:In-Settings} 'Press it once' 6
  [WinE2E]::Press(@($CORNER), 100); $proved = Settled ${function:In-Settings} 'It works' 6
  $done = Button 'Done'; if ($done) { Click-On $done; Start-Sleep -Milliseconds 400 }
  Verdict 'returning user A: Settings saves and proves key left of 1 alone (Backquote)' ((Key-Now) -eq 'Backquote' -and $proved -match 'It works') "saved=$(Key-Now) | $proved"
  $npText2 = Dictate-Notepad 'returning user A Notepad (Backquote)' @($CORNER) 7000 90
  Shot '9-returning-notepad-backquote'
  Verdict 'returning user A: real dictation lands in Notepad using Backquote alone' ($npText2 -match 'dictation test') "text='$npText2'"

  # ===========================================================================
  # PHASE 2B: RETURNING USER WITH INTERRUPTED FIRST RECORDING (audio-saved)
  # ===========================================================================
  Stop-Yap
  Remove-Item $stepsFile, (Join-Path $appData 'speech-setup.json'), (Join-Path $appData 'practice-invite.json'), $prefs -Force -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $appData 'dictation-history') -Recurse -Force -ErrorAction SilentlyContinue
  $appRes = Join-Path (Split-Path $exePath) 'resources\app'
  $histScript = Join-Path $appRes 'history-store.cjs'
  $audioScript = Join-Path $appRes 'recording-audio.cjs'
  node -e "const fs=require('fs'), openHistory=require(process.argv[1]), recAudio=require(process.argv[2]); const raw=fs.readFileSync(process.argv[4]); let pos=12, pcm=null, rate=16000; while(pos+8<=raw.length){const id=raw.toString('ascii',pos,pos+4), sz=raw.readUInt32LE(pos+4); if(id==='fmt ') rate=raw.readUInt32LE(pos+12); if(id==='data'){pcm=raw.subarray(pos+8,pos+8+sz); break;} pos+=8+sz+(sz&1);} const samples=new Float32Array(pcm.length>>1); for(let i=0;i<samples.length;i++) samples[i]=pcm.readInt16LE(i*2)/0x8000; const h=openHistory(process.argv[3]); h.addAudio(recAudio.encode(samples, rate), {recordingMs:4400}); h.close();" $histScript $audioScript (Join-Path $appData 'dictation-history\history.sqlite') $wav
  Start-Yap
  $retryBtn = By-Id 'setup-retry' 45; Shot '10-returning-recovery-prompt'
  Verdict 'returning user B: Setup shows Retry recording for saved failed first recording' ([bool]$retryBtn) "found=$([bool]$retryBtn)"
  $end = (Get-Date).AddMinutes(4); while (-not (Has-Step 'speech_ready') -and (Get-Date) -lt $end) { Start-Sleep -Seconds 1 }
  Verdict 'returning user B: speech model prepares/loads despite audio-saved row in History' (Has-Step 'speech_ready') "speech_ready=$(Has-Step 'speech_ready')"
  if ($retryBtn) {
    Click-On $retryBtn
    $end = (Get-Date).AddSeconds(90); while (-not (Has-Step 'first_dictation') -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 500 }
    Start-Sleep -Seconds 2; Shot '11-returning-recovered'
  }
  $recTxt = node -e "const openHistory=require(process.argv[1]); const h=openHistory(process.argv[2]); const rows=h.list(0); console.log(rows[0]?.text || ''); h.close();" $histScript (Join-Path $appData 'dictation-history\history.sqlite')
  Verdict 'returning user B: Retry recording recovers transcript from saved audio fixture' ($recTxt -match 'dictation test') "recovered='$recTxt'"
  $npText3 = Dictate-Notepad 'returning user B Notepad (Ctrl+Win)' @($CTRL, $WIN) 7000 90
  Shot '12-returning-b-notepad'
  Verdict 'returning user B: subsequent dictation lands in Notepad and records first_app_dictation' (($npText3 -match 'dictation test') -and (Has-Step 'first_app_dictation')) "text='$npText3' first_app_dictation=$(Has-Step 'first_app_dictation')"
} catch {
  Say "FAIL: $_ $($_.ScriptStackTrace)"; Shot 'x-failure'; $script:bad++
} finally {
  $report | Export-Csv -NoTypeInformation (Join-Path $results 'report.csv')
  Stop-Yap
}
Say $(if ($script:bad) { "$($script:bad) FAILED" } else { 'ALL PASS' })
exit [int]($script:bad -gt 0)
