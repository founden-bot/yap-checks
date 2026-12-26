# The Microsoft Store edition updating itself, end to end, on a Windows PC with the Microsoft Store: an OLDER build of
# the Store package (the CI sets an old version before building) signed with a throwaway certificate whose subject is
# the Store identity's publisher, so the Store sees the installed package as its product and offers the live version.
# The packaged app is started the way sign-in starts it; its updater (windows-store-update.cjs) asks the Store, has it
# download the update and install it at a quiet moment; Windows then closes Yap and starts the new version with
# --opened-after-update (restart.node). This script reports what happened at each step and passes when the package
# version rose and Yap runs again from the new package. Run with Windows PowerShell (the Appx cmdlets).
param([string]$Package = '', [int]$Minutes = 12)
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results')
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (-not $Package) { $Package = Get-ChildItem (Join-Path $PSScriptRoot '..\dist-win') -Filter '*-store-*.appx' | Select-Object -First 1 -ExpandProperty FullName }
if (-not $Package) { throw 'Build the Store package first (electron-builder --win appx).' }
Write-Host "Package: $Package"
Write-Host "Windows: $([Environment]::OSVersion.VersionString) $((Get-CimInstance Win32_OperatingSystem).Caption)"
Write-Host "Microsoft Store: $((Get-AppxPackage Microsoft.WindowsStore | Select-Object -First 1).Version)"
Write-Host "Install service: $((Get-Service InstallService -ErrorAction SilentlyContinue).Status)"

$zip = [IO.Compression.ZipFile]::OpenRead($Package)
try { $reader = New-Object IO.StreamReader(($zip.Entries | Where-Object FullName -eq 'AppxManifest.xml').Open()); $manifest = [xml]$reader.ReadToEnd(); $reader.Dispose() } finally { $zip.Dispose() }
$publisher = $manifest.Package.Identity.Publisher
$cert = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature -FriendlyName 'Yap MSIX test' `
  -CertStoreLocation 'Cert:\CurrentUser\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
$pfx = Join-Path $env:TEMP 'yap-store-update.pfx'
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString 'yap-msix-test' -Force -AsPlainText) | Out-Null
$cer = Join-Path $env:TEMP 'yap-store-update.cer'
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
$signtool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter signtool.exe | Where-Object { $_.FullName -like '*\x64\*' -or $_.FullName -like '*\arm64\*' } | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
& $signtool sign /fd SHA256 /f $pfx /p yap-msix-test $Package
if ($LASTEXITCODE -ne 0) { throw 'signtool could not sign the test package' }
Add-AppxPackage -Path $Package
$name = $manifest.Package.Identity.Name
$pkg = Get-AppxPackage -Name $name
$pfn = $pkg.PackageFamilyName
$before = $pkg.Version
Write-Host "Installed $($pkg.PackageFullName) ($before)"

function Health {
  $file = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Packages\$pfn") -Recurse -File -Filter events.json -ErrorAction SilentlyContinue | Where-Object { $_.DirectoryName -like '*\health' } | Select-Object -First 1
  if (-not $file) { return @() }
  # Windows PowerShell hands a JSON array down the pipeline as one object: enumerate it before filtering.
  try { $parsed = Get-Content $file.FullName -Raw | ConvertFrom-Json } catch { return @() }
  return @($parsed | ForEach-Object { $_ } | Where-Object { $_.event -in @('store-update', 'store-restart', 'update-install') })
}
function Yaps { @(Get-CimInstance Win32_Process -Filter "Name='Yap.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' }) }

# 1. What the Store answers inside the package, before the app runs.
$storeExe = Get-ChildItem $pkg.InstallLocation -Recurse -File -Filter store.exe | Select-Object -First 1 -ExpandProperty FullName
$storeOut = Join-Path $results 'store-check-before.json'
Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $storeExe -Args "check --out `"$storeOut`""
$deadline = (Get-Date).AddSeconds(150)
while ((Get-Date) -lt $deadline -and -not ((Test-Path $storeOut) -and (Get-Content $storeOut -Raw))) { Start-Sleep -Seconds 2 }
Write-Host "store.exe check: $(if (Test-Path $storeOut) { (Get-Content $storeOut -Raw).Trim() } else { 'no answer' })"
Write-Host "The Store's live version for this product: $((Invoke-RestMethod 'https://displaycatalog.mp.microsoft.com/v7.0/products/9N43FGHT4TWP?market=US&languages=en-US').Product.DisplaySkuAvailabilities[0].Sku.Properties.Packages.PackageFullName -join ', ')"

# 1b. The relauncher (store.exe relaunch) must end up outside the package, or a held update can never apply. It waits
#     for this script's own process here, so it is ended right after it answered.
$probeOut = Join-Path $results 'relaunch-probe.json'
Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $storeExe -Args "relaunch $PID --out `"$probeOut`""
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline -and -not ((Test-Path $probeOut) -and (Get-Content $probeOut -Raw))) { Start-Sleep -Seconds 1 }
$probe = if (Test-Path $probeOut) { (Get-Content $probeOut -Raw).Trim() } else { 'no answer' }
Write-Host "store.exe relaunch: $probe"
try { $relauncher = $probe | ConvertFrom-Json; if ($relauncher.pid) { Get-CimInstance Win32_Process -Filter "ProcessId=$($relauncher.pid)" | ForEach-Object { Write-Host "  relauncher process: $($_.ExecutablePath) $($_.CommandLine)" }; Stop-Process -Id $relauncher.pid -Force -ErrorAction SilentlyContinue } } catch {}

# 2. The app, started as sign-in starts it, does the rest by itself.
$exe = Join-Path $pkg.InstallLocation 'app\Yap.exe'
Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $exe -Args '--opened-at-login'
$started = Get-Date; $deadline = $started.AddMinutes($Minutes); $seen = 0; $updated = $false
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 10
  $rows = Health
  foreach ($row in $rows | Select-Object -Skip $seen) { Write-Host "  +$([int]((Get-Date) - $started).TotalSeconds)s health $($row | ConvertTo-Json -Compress)" }
  $seen = [math]::Max($seen, $rows.Count)
  $now = Get-AppxPackage -Name $name
  # A function hands back a single result unwrapped: keep it a list.
  $yaps = @(Yaps)
  if ($now.Version -ne $before -and $yaps.Count) {
    # ExecutablePath can read empty for a packaged process; its command line names the package folder.
    $relaunched = $yaps | Where-Object { $_.CommandLine -like "*$($now.PackageFullName)*" } | Select-Object -First 1
    if ($relaunched) {
      Write-Host "  +$([int]((Get-Date) - $started).TotalSeconds)s package $($now.Version), Yap running again: $($relaunched.CommandLine)"
      $updated = $true; break
    }
  }
  if ($now.Version -ne $before) { Write-Host "  +$([int]((Get-Date) - $started).TotalSeconds)s package now $($now.Version); Yap processes: $($yaps.Count)" }
}
$now = Get-AppxPackage -Name $name
Write-Host "Package before $before, after $($now.Version); Yap processes: $((Yaps | ForEach-Object { $_.CommandLine }) -join ' | ')"
$health = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Packages\$pfn") -Recurse -Directory -Filter health -ErrorAction SilentlyContinue | Select-Object -First 1
if ($health) { Copy-Item -Recurse -Force $health.FullName (Join-Path $results 'store-update-health') }
Get-Process Yap, hotkeys, speech, store -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process -Name 'yap-relaunch-*' -ErrorAction SilentlyContinue | Stop-Process -Force
if (-not $updated) { throw "The Store edition did not update itself and start again within $Minutes minutes" }
Write-Host "PASS: the Store edition updated itself from $before to $($now.Version) and Windows started it again."
