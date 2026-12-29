# Microsoft Store edition on Windows (CI or any Windows PC with the Windows SDK): sign the
# MSIX package that electron-builder built (target appx) with a throwaway certificate (the
# Store signs the real package), install it, check what it declares, check that the
# sign-in launch starts the app quietly with the login flag, and dictate into Notepad with
# the packaged app. Chromium's fake capture device plays tests\fixtures\sandbox-dictation.wav
# in place of a microphone; the CI build packs a preview license-config.json, so no
# subscription is needed. Run with Windows PowerShell (the Appx cmdlets).
param([string]$Package = '')
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.IO.Compression.FileSystem
function Save-Screen([string]$name) {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $bitmap.Save((Join-Path $results "$name.png")); $graphics.Dispose(); $bitmap.Dispose()
}
function Stop-Yap { Get-Process Yap, hotkeys, speech -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 2 }
function Wait-Yap([int]$seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) { if (Get-Process hotkeys -ErrorAction SilentlyContinue) { return $true }; Start-Sleep -Seconds 1 }
  return $false
}
if (-not $Package) { $Package = Get-ChildItem (Join-Path $PSScriptRoot '..\dist-win') -Filter '*-store-x64.appx' | Select-Object -First 1 -ExpandProperty FullName }
if (-not $Package) { throw 'Build the Store package first (electron-builder --win appx).' }
Write-Host "Package: $Package ($([math]::Round((Get-Item $Package).Length / 1MB)) MB)"

# 1. Sign with a throwaway certificate whose subject is the manifest's publisher, trust it, install.
$zip = [IO.Compression.ZipFile]::OpenRead($Package)
try { $reader = New-Object IO.StreamReader(($zip.Entries | Where-Object FullName -eq 'AppxManifest.xml').Open()); $manifest = [xml]$reader.ReadToEnd(); $reader.Dispose() } finally { $zip.Dispose() }
$publisher = $manifest.Package.Identity.Publisher
$cert = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature -FriendlyName 'Yap MSIX test' `
  -CertStoreLocation 'Cert:\CurrentUser\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
$pfx = Join-Path $env:TEMP 'yap-msix-test.pfx'
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString 'yap-msix-test' -Force -AsPlainText) | Out-Null
$cer = Join-Path $env:TEMP 'yap-msix-test.cer'
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
$signtool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter signtool.exe | Where-Object FullName -like '*\x64\*' | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
& $signtool sign /fd SHA256 /f $pfx /p yap-msix-test $Package
if ($LASTEXITCODE -ne 0) { throw 'signtool could not sign the test package' }
Add-AppxPackage -Path $Package
$pkg = Get-AppxPackage -Name $manifest.Package.Identity.Name
if (-not $pkg) { throw 'The package did not install' }
$pfn = $pkg.PackageFamilyName
$exe = Join-Path $pkg.InstallLocation 'app\Yap.exe'
Write-Host "Installed $($pkg.PackageFullName) at $($pkg.InstallLocation)"

# 2. What the installed package declares.
$installed = [xml](Get-Content (Join-Path $pkg.InstallLocation 'AppxManifest.xml') -Raw)
$ns = New-Object Xml.XmlNamespaceManager $installed.NameTable
$ns.AddNamespace('m', 'http://schemas.microsoft.com/appx/manifest/foundation/windows10')
$ns.AddNamespace('uap', 'http://schemas.microsoft.com/appx/manifest/uap/windows10')
$ns.AddNamespace('uap10', 'http://schemas.microsoft.com/appx/manifest/uap/windows10/10')
$ns.AddNamespace('desktop', 'http://schemas.microsoft.com/appx/manifest/desktop/windows10')
$ns.AddNamespace('rescap', 'http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities')
# A tile is its picture on the plate Windows draws behind it (BackgroundColor). A mark in the plate's own colour
# is a blank square, which Microsoft refuses as a default image (policy 10.1.1.11, 0.7.77 on Nov 12 2026).
$visual = $installed.SelectSingleNode("//uap:VisualElements", $ns)
$plate = [System.Drawing.ColorTranslator]::FromHtml($visual.BackgroundColor)
function Test-TileShowsMark([string]$relative) {
  $bitmap = New-Object System.Drawing.Bitmap (Join-Path $pkg.InstallLocation $relative)
  try {
    for ($x = 0; $x -lt $bitmap.Width; $x += 2) { for ($y = 0; $y -lt $bitmap.Height; $y += 2) {
      $pixel = $bitmap.GetPixel($x, $y)
      if ($pixel.A -gt 128 -and ([math]::Abs($pixel.R - $plate.R) + [math]::Abs($pixel.G - $plate.G) + [math]::Abs($pixel.B - $plate.B)) -gt 120) { return $true }
    } }
    return $false
  } finally { $bitmap.Dispose() }
}
$tiles = @($visual.Square150x150Logo, $visual.Square44x44Logo, $installed.SelectSingleNode("//uap:DefaultTile", $ns).Wide310x150Logo)
$blankTiles = @($tiles | Where-Object { -not (Test-TileShowsMark $_) })
if ($blankTiles.Count) { Write-Host "blank on the plate $($visual.BackgroundColor): $($blankTiles -join ', ')" }
$checks = [ordered]@{
  tilesShowTheMark = $blankTiles.Count -eq 0
  microphone = [bool]$installed.SelectSingleNode("//m:DeviceCapability[@Name='microphone']", $ns)
  fullTrust = [bool]$installed.SelectSingleNode("//rescap:Capability[@Name='runFullTrust']", $ns)
  activationLink = [bool]$installed.SelectSingleNode("//uap:Protocol[@Name='yap']", $ns)
  startupTask = [bool]$installed.SelectSingleNode("//desktop:StartupTask[@TaskId='YapStartup' and @Enabled='true']", $ns)
  loginFlag = [bool]$installed.SelectSingleNode("//m:Application[@Id='Yap']/m:Extensions/desktop:Extension[@Category='windows.startupTask' and @uap10:Parameters='--opened-at-login']", $ns)
  # The Store refuses a hidden (AppListEntry="none") application without Microsoft's HeadlessAppBypass waiver.
  oneVisibleApplication = $installed.SelectNodes("//m:Application", $ns).Count -eq 1 -and -not $installed.SelectSingleNode("//uap:VisualElements[@AppListEntry='none']", $ns)
}
$checks.GetEnumerator() | ForEach-Object { Write-Host "manifest $($_.Key): $($_.Value)" }
if ($checks.Values -contains $false) { throw 'The installed package fails a check above (a missing declaration, or a blank tile)' }

# 3. A launch with the login flag the startup task passes (Windows runs the task only at sign-in)
#    stays inside the package and opens no window.
Stop-Yap
Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $exe -Args '--opened-at-login'
if (-not (Wait-Yap 90)) { Save-Screen 'msix-login-failure'; throw 'The login launch did not start the app' }
Start-Sleep -Seconds 8
$main = Get-CimInstance Win32_Process -Filter "Name='Yap.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' } | Select-Object -First 1
Write-Host "login launch command line: $($main.CommandLine)"
if ($main.CommandLine -notmatch '--opened-at-login') { throw 'The login launch did not carry --opened-at-login' }
if ($main.ExecutablePath -notlike "$($pkg.InstallLocation)*") { throw "The app ran outside its package: $($main.ExecutablePath)" }
# The small floating microphone may show; the app window (820 x 760) must not.
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class YapWindows {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  public static List<string> Large(int[] pids) {
    var found = new List<string>(); var set = new HashSet<int>(pids);
    EnumWindows((h, l) => { uint pid; GetWindowThreadProcessId(h, out pid); RECT r;
      if (set.Contains((int)pid) && IsWindowVisible(h) && GetWindowRect(h, out r) && r.right - r.left >= 500 && r.bottom - r.top >= 400)
        found.Add((r.right - r.left) + "x" + (r.bottom - r.top)); return true; }, IntPtr.Zero);
    return found;
  }
}
'@
$large = [YapWindows]::Large([int[]](Get-Process Yap | ForEach-Object Id))
Save-Screen 'msix-login'
# One window is meant: the first time the speech model is ready on an install that never dictated, the app comes back once,
# on its first sentence (main.js invitePractice, which writes practice-invite.json). On Dec 24 2026 this runner had the
# model within these seconds. A second login launch must then stay quiet, with the model ready from the start.
if ($large.Count) {
  $invited = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Packages\$pfn") -Recurse -File -Filter practice-invite.json -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $invited) {
    $events = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Packages\$pfn") -Recurse -Directory -Filter health -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($events) { Copy-Item -Recurse -Force $events.FullName (Join-Path $results 'msix-login-health') }
    throw "A login launch opened the app window ($($large -join ', ')), and not to offer the first sentence"
  }
  Write-Host 'The model was ready at once, so the app offered its first sentence. Launching at login again.'
  Stop-Yap
  Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $exe -Args '--opened-at-login'
  if (-not (Wait-Yap 90)) { Save-Screen 'msix-login-failure'; throw 'The second login launch did not start the app' }
  Start-Sleep -Seconds 20
  $large = [YapWindows]::Large([int[]](Get-Process Yap | ForEach-Object Id))
  Save-Screen 'msix-login-again'
}
if ($large.Count) { throw "A login launch opened the app window ($($large -join ', '))" }
if (Test-Path (Join-Path $env:LOCALAPPDATA 'yap-updater')) { throw 'The Store edition prepared the direct edition''s updater' }
Write-Host 'PASS: the sign-in launch runs inside the package with the login flag, opens no window and downloads no installer of its own.'

# 3b. The Store edition asks the Microsoft Store for its own updates (windows-store-update.cjs, native/win/store.c) and
#     registers for Windows to start it again after one (native/win/restart.c). Its first check comes 20 seconds after
#     launch; this runner may have no Microsoft Store, so any well-formed answer passes, a crash or no answer fails.
function Read-Health {
  $file = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Packages\$pfn") -Recurse -File -Filter events.json -ErrorAction SilentlyContinue | Where-Object { $_.DirectoryName -like '*\health' } | Select-Object -First 1
  if (-not $file) { return @() }
  try { return @(Get-Content $file.FullName -Raw | ConvertFrom-Json) } catch { return @() }
}
$deadline = (Get-Date).AddSeconds(180); $rows = @()
while ((Get-Date) -lt $deadline) {
  $rows = Read-Health
  if (($rows | Where-Object event -eq 'store-restart') -and ($rows | Where-Object event -eq 'store-update')) { break }
  Start-Sleep -Seconds 3
}
$restart = $rows | Where-Object event -eq 'store-restart' | Select-Object -Last 1
$update = $rows | Where-Object event -eq 'store-update' | Select-Object -Last 1
Write-Host "store-restart: $($restart | ConvertTo-Json -Compress)"
Write-Host "store-update: $($update | ConvertTo-Json -Compress)"
$storeExe = Get-ChildItem $pkg.InstallLocation -Recurse -File -Filter store.exe | Select-Object -First 1 -ExpandProperty FullName
$storeOut = Join-Path $results 'store-check.json'
Remove-Item $storeOut -ErrorAction SilentlyContinue
Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $storeExe -Args "check --out `"$storeOut`""
$deadline = (Get-Date).AddSeconds(150)
while ((Get-Date) -lt $deadline -and -not ((Test-Path $storeOut) -and (Get-Content $storeOut -Raw))) { Start-Sleep -Seconds 2 }
$answer = if (Test-Path $storeOut) { (Get-Content $storeOut -Raw).Trim() } else { '' }
Write-Host "store.exe check inside the package: $answer"
if (-not $answer) { throw 'store.exe gave no answer inside the package' }
$parsed = ($answer -split "`r?`n")[-1] | ConvertFrom-Json
if ($parsed.event -notin @('updates', 'error')) { throw "store.exe answered something unexpected: $answer" }
if (-not $restart -or $restart.outcome -ne 'registered') { throw 'The Store edition did not register for its restart after an update' }
if (-not $update) { throw 'The Store edition did not ask the Microsoft Store for an update within three minutes' }
if ($update.stage -eq 'spawn') { throw 'The Store edition could not start its Store helper' }
Write-Host "PASS: the Store edition registered its restart and asked the Microsoft Store ($($parsed.event)$(if ($parsed.stage) { ' at ' + $parsed.stage + ' ' + $parsed.hr }))."

# 4. Dictate into Notepad with the packaged app.
Stop-Yap
$wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $exe -Args "--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=$wav"
if (-not (Wait-Yap 90)) { Save-Screen 'msix-dictation-failure'; throw 'The packaged app did not start its hotkey helper' }
Start-Sleep -Seconds 15
$driver = Join-Path $PSScriptRoot 'windows-desktop.ps1'
$output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver -Scenario dictate -HoldMs 9000 -WaitMs 240000 2>&1 | Out-String
Save-Screen 'msix-dictation'
$health = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Packages\$pfn") -Recurse -Directory -Filter health -ErrorAction SilentlyContinue | Select-Object -First 1
if ($health) { Copy-Item -Recurse -Force $health.FullName (Join-Path $results 'msix-health') }
Stop-Yap
$line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
if (-not $line) { Write-Host $output; throw 'The desktop driver gave no result' }
$result = $line.Substring(7) | ConvertFrom-Json
Write-Host "dictation: $($line.Substring(7))"
if ($result.error) { throw $result.error }
if ($result.text -notmatch 'voice dictation test\. My spoken words? stay on this device') { throw "Notepad does not contain the dictated sentence: '$($result.text)'" }
Write-Host "PASS: the Store package recorded the sample voice, transcribed it on the PC and typed '$($result.text.Trim())' into Notepad ($($result.waitedMs) ms after release)."
Remove-AppxPackage -Package $pkg.PackageFullName
