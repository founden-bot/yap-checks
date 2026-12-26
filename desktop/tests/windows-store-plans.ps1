# The Microsoft Store edition's own plans on a real Windows: installs the package exactly as built (a throwaway
# certificate signs a test copy), asks plans.exe inside it what is on sale and owned, reads a product the Store knows
# with the test probe, opens the Store's window from Electron with buy.node, and reads what the packaged app itself
# recorded. A runner has no Microsoft account, so nothing can be bought here. Run with Windows PowerShell.
param([string]$Package = '', [string]$Product = '9N43FGHT4TWP')
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.IO.Compression.FileSystem
function Save-Screen([string]$name) {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap); $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $bitmap.Save((Join-Path $results "$name.png")); $graphics.Dispose(); $bitmap.Dispose()
}
$arch = if ((Get-CimInstance Win32_Processor | Select-Object -First 1).Architecture -eq 12) { 'arm64' } else { 'x64' }
if (-not $Package) { $Package = Get-ChildItem (Join-Path $PSScriptRoot '..\dist-win') -Filter "*-store-$arch.appx" | Select-Object -First 1 -ExpandProperty FullName }
if (-not $Package) { throw "No Store package for $arch" }
$zip = [IO.Compression.ZipFile]::OpenRead($Package)
try { $reader = New-Object IO.StreamReader(($zip.Entries | Where-Object FullName -eq 'AppxManifest.xml').Open()); $manifest = [xml]$reader.ReadToEnd(); $reader.Dispose() } finally { $zip.Dispose() }
$cert = New-SelfSignedCertificate -Type Custom -Subject $manifest.Package.Identity.Publisher -KeyUsage DigitalSignature -FriendlyName 'Yap plans test' -CertStoreLocation 'Cert:\CurrentUser\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
$pfx = Join-Path $env:TEMP 'yap-plans-test.pfx'; $cer = Join-Path $env:TEMP 'yap-plans-test.cer'
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString 'yap-plans-test' -Force -AsPlainText) | Out-Null
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
$tool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter signtool.exe | Where-Object FullName -like "*\$arch\*" | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
& $tool sign /fd SHA256 /f $pfx /p yap-plans-test $Package | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'signtool could not sign the test package' }
Add-AppxPackage -Path $Package
$pkg = Get-AppxPackage -Name $manifest.Package.Identity.Name
$pfn = $pkg.PackageFamilyName; $bin = Join-Path $pkg.InstallLocation "app\resources\app\native\bin\win32-$arch"
Write-Host "Installed $($pkg.PackageFullName) on $((Get-CimInstance Win32_OperatingSystem).Caption) ($arch)"
Write-Host "Microsoft Store app: $((Get-AppxPackage Microsoft.WindowsStore).Version) purchase app: $((Get-AppxPackage Microsoft.StorePurchaseApp).Version)"

function Wait-File([string]$file, [int]$seconds, [string]$has = '') {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) { if ((Test-Path $file) -and ($text = Get-Content $file -Raw -ErrorAction SilentlyContinue) -and (-not $has -or $text.Contains($has))) { return $text.Trim() }; Start-Sleep -Milliseconds 500 }
  return ''
}
# Every visible window with its program, in front first.
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class YapWindows {
  delegate bool Each(IntPtr window, IntPtr unused);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr unused);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int room);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int room);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint which);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int what, out int value, int size);
  public static string[] List() {
    var rows = new List<string>();
    EnumWindows((window, unused) => {
      int cloaked; if (!IsWindowVisible(window) || (DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0)) return true;
      uint process; GetWindowThreadProcessId(window, out process); var title = new StringBuilder(200); var kind = new StringBuilder(200);
      GetWindowText(window, title, 200); GetClassName(window, kind, 200);
      string name = "?"; try { name = System.Diagnostics.Process.GetProcessById((int)process).ProcessName; } catch {}
      uint ownerProcess = 0; var owner = GetWindow(window, 4); if (owner != IntPtr.Zero) GetWindowThreadProcessId(owner, out ownerProcess);
      string ownerName = ""; try { if (ownerProcess != 0) ownerName = " owned by " + System.Diagnostics.Process.GetProcessById((int)ownerProcess).ProcessName; } catch {}
      rows.Add(name + " [" + kind + "] " + title + ownerName); return true;
    }, IntPtr.Zero);
    return rows.ToArray();
  }
}
'@
Write-Host "windows before: $([YapWindows]::List() -join ' | ')"
# A fresh Windows 11 stands on its first-start questions, over everything else.
Get-Process WWAHost, UserOOBEBroker, CloudExperienceHostBroker, msoobe, WebExperienceHostApp -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "closing $($_.ProcessName)"; Stop-Process $_ -Force -ErrorAction SilentlyContinue }
$failures = @()
# 1. The helper inside the package: one well-formed line for each question.
foreach ($mode in 'products', 'licences') {
  $file = Join-Path $results "plans-$mode.json"
  Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command (Join-Path $bin 'plans.exe') -Args "$mode --out `"$file`""
  $answer = Wait-File $file 90
  Write-Host "plans.exe ${mode}: $answer"
  $event = if ($answer) { ($answer | ConvertFrom-Json).event } else { '' }
  if ($event -notin $mode, 'error') { $failures += "plans.exe $mode answered '$answer'" }
}
# 2. What the helper reads of a product, on one the Store knows (Yap itself).
$file = Join-Path $results 'plans-product.json'
Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command (Resolve-Path (Join-Path $PSScriptRoot 'windows-plans-probe.exe')).Path -Args "product $Product --out `"$file`""
$answer = Wait-File $file 90
Write-Host "a known product: $answer"
if (-not $answer) { $failures += 'the probe gave no answer' }
elseif (($parsed = $answer | ConvertFrom-Json).event -eq 'products' -and $parsed.items.Count -and ($parsed.items[0].storeId -ne $Product -or -not $parsed.items[0].price)) { $failures += "the probe read the product wrongly: $answer" }
# 3. The Store's window over an Electron window.
$electron = (Resolve-Path (Join-Path $PSScriptRoot '..\node_modules\electron\dist\electron.exe')).Path
$file = Join-Path $results 'store-buy.json'; $script = (Resolve-Path (Join-Path $PSScriptRoot 'windows-store-buy.cjs')).Path
Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $electron -Args "`"$script`" --id=$Product --node=`"$(Join-Path $bin 'buy.node')`" --out=`"$file`""
[void](Wait-File $file 60 '"begin"'); Start-Sleep -Seconds 12; Save-Screen 'store-buy'
Write-Host "windows while the purchase is open: $([YapWindows]::List() -join ' | ')"
$answer = Wait-File $file 90 '"done":true'
Write-Host "buy.node: $answer"
if (-not $answer) { $failures += "buy.node: the app ended or gave no answer ($(if (Test-Path $file) { Get-Content $file -Raw }))" }
else {
  $buy = $answer | ConvertFrom-Json
  if ($buy.error) { $failures += $buy.error }
  if (($buy.functions -join ',') -ne 'begin,poll') { $failures += "buy.node offers '$($buy.functions -join ',')'" }
  if ($buy.noWindow -ne '0x80070578' -or $buy.noId -ne '0x80070057') { $failures += "buy.node let a wrong window or no product through ($($buy.noWindow), $($buy.noId))" }
  if ($buy.begin -eq '0x0' -and $buy.second -ne '0x800700AA') { $failures += "a second purchase was not refused while the first was open ($($buy.second))" }
}
Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
# 4. The packaged app asks by itself, 20 seconds after its start, and keeps running.
Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command (Join-Path $pkg.InstallLocation 'app\Yap.exe')
$row = $null; $deadline = (Get-Date).AddSeconds(200)
while ((Get-Date) -lt $deadline -and -not $row) {
  Start-Sleep -Seconds 3
  $log = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Packages\$pfn") -Recurse -File -Filter events.json -ErrorAction SilentlyContinue | Where-Object { $_.DirectoryName -like '*\health' } | Select-Object -First 1
  # Windows PowerShell hands a JSON list on as one object, so the rows are gone through one by one.
  if ($log) { try { $rows = Get-Content $log.FullName -Raw | ConvertFrom-Json; foreach ($one in $rows) { if ($one.event -eq 'store-plans') { $row = $one } } } catch {} }
}
Save-Screen 'store-plans-app'
if ($log) { Copy-Item $log.FullName (Join-Path $results 'store-plans-events.json') -Force }
Write-Host "the app recorded: $($row | ConvertTo-Json -Compress)"
if (-not $row) { $failures += 'the app did not ask the Store for its plans' } elseif ($row.stage -in 'spawn', 'exit', 'answer', 'timeout') { $failures += "the app could not run its helper ($($row.stage) $($row.hr))" }
if (-not (Get-Process Yap -ErrorAction SilentlyContinue)) { $failures += 'Yap is no longer running' }
Get-Process Yap, hotkeys, speech -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-AppxPackage -Package $pkg.PackageFullName
if ($failures.Count) { throw ($failures -join "`n") }
Write-Host 'PASS: inside its package the app asks the Microsoft Store for its plans in a process of its own, reads a product and its price, and opens the Store window without stopping.'
