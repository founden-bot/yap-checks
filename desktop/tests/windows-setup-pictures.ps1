# The pictures in setup's microphone step on Windows (desktop/setup-pictures/win-*.png) are real screenshots of
# Windows Settings, taken here on a CI runner with the Store test package installed (windows-msix.ps1 first), so the
# app list shows Yap's own switch. The page is opened with the same ms-settings: link the app's button opens
# (desktop/platform.cjs), each switch the steps name is found by its label through UI Automation, scrolled into view
# and photographed, and every element's position is written beside the pictures (rects.json) so the highlight is
# drawn exactly on it. Run with Windows PowerShell.
$ErrorActionPreference = 'Stop'
$out = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results\setup-pictures')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Win {
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hgt, bool repaint);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)] public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName; public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra; public int dmFields, dmPositionX, dmPositionY, dmDisplayOrientation, dmDisplayFixedOutput;
    public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency, dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight; }
  [DllImport("user32.dll")] public static extern bool EnumDisplaySettings(string dev, int mode, ref DEVMODE dm);
  [DllImport("user32.dll")] public static extern int ChangeDisplaySettings(ref DEVMODE dm, int flags);
}
"@
# A larger screen than the runner's 1024 x 768, when the display allows it, so the window shows the whole section.
$dm = New-Object Win+DEVMODE; $dm.dmSize = [System.Runtime.InteropServices.Marshal]::SizeOf($dm)
if ([Win]::EnumDisplaySettings($null, -1, [ref]$dm)) { $dm.dmPelsWidth = 1920; $dm.dmPelsHeight = 1080; $dm.dmFields = 0x180000; Write-Host "resolution change: $([Win]::ChangeDisplaySettings([ref]$dm, 0))" }
Start-Sleep -Seconds 2
$area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
Write-Host "screen: $([System.Windows.Forms.Screen]::PrimaryScreen.Bounds) working area: $area"

# Yap from the Store has its own switch in the list of apps: install the test package windows-msix.ps1 signed (it
# removes it when its own test ends), and open it once so Windows has seen it.
$appx = Get-ChildItem (Join-Path $PSScriptRoot '..\dist-win') -Filter '*-store-x64.appx' | Select-Object -First 1 -ExpandProperty FullName
if ($appx) {
  try {
    Add-AppxPackage -Path $appx
    $pkg = Get-AppxPackage | Where-Object { $_.InstallLocation -and (Test-Path (Join-Path $_.InstallLocation 'app\Yap.exe')) } | Select-Object -First 1
    Write-Host "installed: $($pkg.PackageFullName)"
    $appId = @((Get-AppxPackageManifest $pkg).Package.Applications.Application)[0].Id; Start-Process "shell:AppsFolder\$($pkg.PackageFamilyName)!$appId" -ErrorAction SilentlyContinue; Start-Sleep -Seconds 12
    Get-Process Yap, hotkeys, speech -ErrorAction SilentlyContinue | Stop-Process -Force
  } catch { Write-Host "Store package not installed: $_" }
}

# What the page shows when every switch is on: the steps' end state. Device-wide access is the machine's, the rest the
# person's own.
foreach ($root in 'HKLM:', 'HKCU:') {
  $key = "$root\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"
  New-Item -Force $key | Out-Null; Set-ItemProperty $key Value Allow
}
New-Item -Force 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged' | Out-Null
Set-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged' Value Allow

$ae = [System.Windows.Automation.AutomationElement]
function Settings-Window {
  for ($i = 0; $i -lt 30; $i++) {
    $w = $ae::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition($ae::NameProperty, 'Settings')))
    if ($w) { return $w }; Start-Sleep -Milliseconds 500
  }
  throw 'Settings did not open'
}
function Dump($window, [string]$name) {
  $all = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $rows = foreach ($e in $all) {
    $c = $e.Current; $r = $c.BoundingRectangle
    if ($c.Name -and -not $r.IsEmpty -and $r.Width -gt 0) { [ordered]@{ name = $c.Name; type = $c.ControlType.ProgrammaticName; x = $r.X; y = $r.Y; w = $r.Width; h = $r.Height } }
  }
  $wr = $window.Current.BoundingRectangle
  [ordered]@{ window = [ordered]@{ x = $wr.X; y = $wr.Y; w = $wr.Width; h = $wr.Height }; elements = @($rows) } | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $out "$name.json") -Encoding UTF8
  $bitmap = New-Object System.Drawing.Bitmap ([int]$wr.Width), ([int]$wr.Height)
  $g = [System.Drawing.Graphics]::FromImage($bitmap)
  $g.CopyFromScreen([int]$wr.X, [int]$wr.Y, 0, 0, $bitmap.Size)
  $bitmap.Save((Join-Path $out "$name.png")); $g.Dispose(); $bitmap.Dispose()
  Write-Host "$name : window $($wr) with $(@($rows).Count) named elements"
}
function Into-View($window, [string]$label) {
  $e = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition($ae::NameProperty, $label)))
  if (-not $e) { Write-Host "not found: $label"; return $false }
  try { $e.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView() } catch { Write-Host "no scroll pattern on $label" }
  Start-Sleep -Milliseconds 900; return $true
}
function Open-Page([string]$uri) {
  Get-Process SystemSettings -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 1
  Start-Process $uri; Start-Sleep -Seconds 6
  $w = Settings-Window
  $handle = [IntPtr]$w.Current.NativeWindowHandle
  [Win]::ShowWindow($handle, 1) | Out-Null; [Win]::MoveWindow($handle, $area.X, $area.Y, $area.Width, $area.Height, $true) | Out-Null; [Win]::SetForegroundWindow($handle) | Out-Null
  Start-Sleep -Seconds 2
  return Settings-Window
}

# The microphone page: the device-wide switch and the apps' switch at the top, Yap's own switch in the list of apps
# (the Store edition), and the desktop apps' switch at the end (the direct edition).
$w = Open-Page 'ms-settings:privacy-microphone'
Dump $w 'win-mic-top'
if (Into-View $w 'Yap') { Dump $w 'win-mic-yap' }
foreach ($label in 'Let desktop apps access your microphone', 'Let desktop apps access your microphone ') { if (Into-View $w $label) { Dump $w 'win-mic-desktop'; break } }
# The sound page, where a missing or silent microphone is chosen.
$w = Open-Page 'ms-settings:sound'
Dump $w 'win-sound-top'
foreach ($label in 'Input', 'Choose a device for speaking or recording') { if (Into-View $w $label) { Dump $w 'win-sound-input'; break } }
Get-Process SystemSettings -ErrorAction SilentlyContinue | Stop-Process -Force
Get-ChildItem $out | ForEach-Object { Write-Host $_.Name $_.Length }
