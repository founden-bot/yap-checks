# Diagnostic for the Microsoft Store edition's update on a PC with the Store: an OLDER Store package (throwaway
# certificate whose subject is the Store publisher) is installed and NEVER started; store.exe asks the Store to
# download and install its update from inside the package, then the package version is watched for five minutes and
# Windows' own AppX deployment log is printed. It tells whether Windows applies a Store update of a package that is
# not in use, and why not when it does not. Windows PowerShell (the Appx cmdlets).
param([string]$Package = '')
$ErrorActionPreference = 'Stop'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results')
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (-not $Package) { $Package = Get-ChildItem (Join-Path $PSScriptRoot '..\dist-win') -Filter '*-store-*.appx' | Select-Object -First 1 -ExpandProperty FullName }
$zip = [IO.Compression.ZipFile]::OpenRead($Package)
try { $reader = New-Object IO.StreamReader(($zip.Entries | Where-Object FullName -eq 'AppxManifest.xml').Open()); $manifest = [xml]$reader.ReadToEnd(); $reader.Dispose() } finally { $zip.Dispose() }
$cert = New-SelfSignedCertificate -Type Custom -Subject $manifest.Package.Identity.Publisher -KeyUsage DigitalSignature -FriendlyName 'Yap MSIX test' `
  -CertStoreLocation 'Cert:\CurrentUser\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
$pfx = Join-Path $env:TEMP 'yap-store-probe.pfx'
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString 'yap-msix-test' -Force -AsPlainText) | Out-Null
$cer = Join-Path $env:TEMP 'yap-store-probe.cer'
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
$signtool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter signtool.exe | Where-Object { $_.FullName -like '*\x64\*' -or $_.FullName -like '*\arm64\*' } | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
& $signtool sign /fd SHA256 /f $pfx /p yap-msix-test $Package | Out-Null
Add-AppxPackage -Path $Package
$name = $manifest.Package.Identity.Name
$pkg = Get-AppxPackage -Name $name
$pfn = $pkg.PackageFamilyName
$started = Get-Date
Write-Host "Windows: $((Get-CimInstance Win32_OperatingSystem).Caption) $([Environment]::OSVersion.Version); Store $((Get-AppxPackage Microsoft.WindowsStore).Version)"
Write-Host "Installed $($pkg.PackageFullName), SignatureKind $($pkg.SignatureKind)"
$storeExe = Get-ChildItem $pkg.InstallLocation -Recurse -File -Filter store.exe | Select-Object -First 1 -ExpandProperty FullName
function Store([string]$mode, [int]$seconds) {
  $out = Join-Path $results "probe-$mode.json"
  Remove-Item $out -ErrorAction SilentlyContinue
  Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $storeExe -Args "$mode --out `"$out`""
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    if ((Test-Path $out) -and ((Get-Content $out -Raw) -match '"event":"(updates|downloaded|installed|error)"') -and -not (Get-Process store -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Seconds 2
  }
  Write-Host "  +$([int]((Get-Date) - $started).TotalSeconds)s store.exe $mode -> $(if (Test-Path $out) { (Get-Content $out -Raw).Trim() -replace "`r?`n", ' | ' } else { 'no answer' }); package $((Get-AppxPackage -Name $name).Version)"
}
Store 'check' 120
Store 'download' 600
Store 'install' 600
for ($i = 0; $i -lt 30; $i++) {
  $now = Get-AppxPackage -Name $name
  if ($now.Version -ne $pkg.Version) { Write-Host "  +$([int]((Get-Date) - $started).TotalSeconds)s package is now $($now.PackageFullName), SignatureKind $($now.SignatureKind)"; break }
  Start-Sleep -Seconds 10
}
Write-Host "Package after: $((Get-AppxPackage -Name $name).PackageFullName)"
Write-Host 'AppX deployment log for the package (newest last):'
Get-WinEvent -LogName 'Microsoft-Windows-AppXDeploymentServer/Operational' -MaxEvents 400 -ErrorAction SilentlyContinue |
  Where-Object { $_.TimeCreated -ge $started -and ($_.Message -match 'YapDictation' -or $_.LevelDisplayName -ne 'Information') } |
  Sort-Object TimeCreated | Select-Object -Last 40 |
  ForEach-Object { Write-Host "  $($_.TimeCreated.ToString('HH:mm:ss')) [$($_.Id) $($_.LevelDisplayName)] $(($_.Message -replace '\s+', ' ').Substring(0, [Math]::Min(300, ($_.Message -replace '\s+', ' ').Length)))" }
Write-Host 'Store install log (InstallService):'
Get-WinEvent -LogName 'Microsoft-Windows-Store/Operational' -MaxEvents 200 -ErrorAction SilentlyContinue |
  Where-Object { $_.TimeCreated -ge $started } | Sort-Object TimeCreated | Select-Object -Last 25 |
  ForEach-Object { Write-Host "  $($_.TimeCreated.ToString('HH:mm:ss')) [$($_.Id)] $(($_.Message -replace '\s+', ' ').Substring(0, [Math]::Min(250, ($_.Message -replace '\s+', ' ').Length)))" }
