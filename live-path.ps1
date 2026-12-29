# The whole way of a new Windows visitor on the live site, in one run on a fresh machine: the button on
# the live download page in Edge, the install from the Microsoft Store, dictations into Notepad until the free try is used up by speech alone,
# the stop, the account made with the emailed code, the live Stripe checkout the app opens, and dictation afterwards.
# Nothing is paid. The app is the released one, unchanged; the test mark keeps this machine out of the counts.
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
function Shot([string]$name) {
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $m = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($m)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $m.Save((Join-Path $results "$name.png")); $g.Dispose(); $m.Dispose()
}
function Windows-Of([string[]]$names) {
  $ids = @(Get-Process $names -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  @($AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition) | Where-Object { $ids -contains $_.Current.ProcessId })
}
function Of-Type($root, $type) { @($root.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $type)))) }
function By-Id([string]$id, [int]$seconds) {
  $until = (Get-Date).AddSeconds($seconds); $cond = New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, $id)
  do { foreach ($w in Windows-Of 'Yap') { $f = $w.FindFirst($TS::Descendants, $cond); if ($f -and $f.Current.BoundingRectangle.Width -gt 0) { return $f } }; Start-Sleep -Milliseconds 500 } while ((Get-Date) -lt $until)
}
function Click-On($element) {
  try { $element.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView(); Start-Sleep -Milliseconds 600 } catch {}
  $r = $element.Current.BoundingRectangle; [Mouse]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
}
function Address-Of($window) {
  $bar = Of-Type $window $CT::Edit | Where-Object { $_.Current.Name -eq 'Address and search bar' } | Select-Object -First 1
  if ($bar) { return $bar.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value }
}
# Only the site and page of an address: the rest of a sign-in or checkout address is private.
function Page-Name([string]$address) { if (-not $address) { return '' }; if ($address -notmatch '^https?://') { $address = "https://$address" }; try { $u = [Uri]$address; return $u.Host + (($u.AbsolutePath -split '/')[0..1] -join '/') } catch { return '?' } }
$appData = Join-Path $env:APPDATA 'Yap'; $stepsFile = Join-Path $appData 'app-steps.json'; $tryFile = Join-Path $appData 'try.json'
function Steps { try { (Get-Content $stepsFile -Raw | ConvertFrom-Json).steps } catch { $null } }
function Used { try { [int64](Get-Content $tryFile -Raw | ConvertFrom-Json).usedMs } catch { 0 } }
function Dictate([string]$label, [int]$hold, [int]$wait) {
  $out = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'windows-desktop.ps1') -Scenario dictate -HoldMs $hold -WaitMs $wait 2>&1 | Out-String
  $line = ($out -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
  if (-not $line) { Write-Host $out; throw "$label gave no result" }
  $r = $line.Substring(7) | ConvertFrom-Json
  if ($r.error) { throw "$label failed: $($r.error)" }
  $words = @(("$($r.text)" -split '\s+') | Where-Object { $_ }).Count
  Say "$label held $([int]($hold / 1000)) s: $words words typed into Notepad $($r.waitedMs) ms after letting go; try used $([int]((Used) / 1000)) s; '$("$($r.text)".Substring(0, [Math]::Min(90, "$($r.text)".Length)))'"
  return [pscustomobject]@{ label = $label; words = $words; afterMs = $r.waitedMs; text = "$($r.text)" }
}
$failures = @()
try {
  # 1. The download, by a click in Edge on the live page.
  New-Item -Force 'HKLM:\SOFTWARE\Policies\Microsoft\Edge' | Out-Null
  Set-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Edge' HideFirstRunExperience 1 -Type DWord
  Start-Process 'https://yapapp.cc/download'
  $link = $null; $until = (Get-Date).AddSeconds(60)
  while (-not $link -and (Get-Date) -lt $until) {
    Start-Sleep -Seconds 3
    foreach ($w in Windows-Of 'msedge') { [void][Mouse]::ShowWindow([IntPtr]$w.Current.NativeWindowHandle, 3); $link = Of-Type $w $CT::Hyperlink | Where-Object { $_.Current.Name -like 'Get Yap for Windows*' } | Select-Object -First 1; if ($link) { break } }
  }
  Shot '1-download-page'
  if (-not $link) { throw 'The live download page shows no Windows button in Edge' }
  Say "download page: button '$($link.Current.Name)'"
  Click-On $link; $page = ''; $until = (Get-Date).AddSeconds(40)
  while ($page -notlike '*microsoft.com*' -and (Get-Date) -lt $until) { Start-Sleep -Seconds 2; foreach ($w in Windows-Of 'msedge') { $page = Address-Of $w } }
  Start-Sleep -Seconds 6; Shot '2-store-page'
  if ($page -notmatch '9N43FGHT4TWP') { throw "The button did not open the Store listing: $(Page-Name $page)" }
  $title = (Windows-Of 'msedge' | Select-Object -First 1).Current.Name; Say "the button opened the Microsoft Store listing: '$title'"; $report.storePage = $title
  Get-Process msedge -ErrorAction SilentlyContinue | Stop-Process -Force

  # 2. The install from the Store itself. The test mark is written first and stays: a Store package cannot be told to name
  # itself a test machine, so this run reports nothing and what the app would send is read from its own record.
  New-Item -ItemType Directory -Force "$env:ProgramData\Yap" | Out-Null; Set-Content "$env:ProgramData\Yap\test-machine" 'live path run'
  $began = Get-Date; $out = winget install --id 9N43FGHT4TWP --source msstore --accept-package-agreements --accept-source-agreements --disable-interactivity 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { Write-Host $out; throw "The Microsoft Store did not install it ($LASTEXITCODE)" }
  $package = Get-AppxPackage | Where-Object { $_.Name -like '*YapDictation*' } | Select-Object -First 1
  $exe = Join-Path $package.InstallLocation 'app\Yap.exe'; $config = Get-Content (Join-Path $package.InstallLocation 'app\resources\app\license-config.json') -Raw | ConvertFrom-Json
  $report.storeVersion = "$($package.Version)"; $report.tryMinutes = $config.tryMinutes; $report.tryDays = $config.tryDays
  Say "installed from the Microsoft Store in $([int]((Get-Date) - $began).TotalSeconds) s: $($package.Version), $($package.SignatureKind), free try $($config.tryMinutes) minutes, day limit $($config.tryDays)"
  Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
  $appData = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalCache\Roaming\Yap"; $stepsFile = Join-Path $appData 'app-steps.json'; $tryFile = Join-Path $appData 'try.json'
  $install = 'f' + [Guid]::NewGuid().ToString().Substring(1)
  New-Item -ItemType Directory -Force $appData | Out-Null; [IO.File]::WriteAllText($stepsFile, "{`"install`":`"$install`"}")

  # 3. First start and the first dictation.
  $wav = (Resolve-Path (Join-Path $PSScriptRoot 'fixtures\sandbox-dictation.wav')).Path
  Invoke-CommandInDesktopPackage -PackageFamilyName $package.PackageFamilyName -AppId 'Yap' -Command $exe -Args "--force-renderer-accessibility --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=$wav"
  $opened = Get-Date; $until = $opened.AddMinutes(10)
  Start-Sleep -Seconds 8; Shot '4-first-start'
  while ((Get-Date) -lt $until -and -not (Steps).speech_ready) { Start-Sleep -Seconds 2 }
  if (-not (Steps).speech_ready) { throw "The speech model was not ready in 10 minutes (steps: $((Steps).PSObject.Properties.Name -join ', '))" }
  $report.modelReadySeconds = [int]((Get-Date) - $opened).TotalSeconds; Say "speech model ready $($report.modelReadySeconds) s after the first start"
  Start-Sleep -Seconds 3; Shot '5-ready'
  $dictations = @(Dictate 'first dictation' 9000 180000)
  if ($dictations[0].text -notmatch 'dictation test') { throw 'The first dictation was not typed' }
  # 4. The rest of the 2 free minutes, by speaking.
  for ($i = 2; $i -le 5 -and (Used) -lt 120000; $i++) { $dictations += Dictate "dictation $i" 58000 180000 }
  $report.dictations = @($dictations | Select-Object label, words, afterMs); $report.tryUsedSeconds = [int]((Used) / 1000)
  if ((Used) -lt 120000) { throw "The try was not used up: $(Used) ms" }
  # 5. The stop.
  $stop = Dictate 'press after the try' 3000 6000
  if ($stop.text) { throw "Dictation went on after the try: '$($stop.text)'" }
  Shot '6-stop'
  $button = $null; foreach ($w in Windows-Of 'Yap') { $button = Of-Type $w $CT::Button | Where-Object { $_.Current.Name -eq 'Create account' -and $_.Current.BoundingRectangle.Width -gt 0 } | Select-Object -First 1; if ($button) { break } }
  if (-not $button) { throw 'The bar offers no Create account at the stop' }
  Click-On $button
  $email = By-Id 'signup-email' 20
  if (-not $email) { Shot 'x-no-form'; throw 'Create account opened no email field' }
  Start-Sleep -Seconds 1; Shot '7-form'
  $pro = By-Id 'signup-pro' 5
  if (-not $pro) { throw 'The form shows no Pro offer' }
  Say "stop: form open, offer '$($pro.Current.Name)'"; $report.offer = $pro.Current.Name
  # 6. The account: this repository's own address with a tag; the emailed code comes back encrypted for this machine.
  $author = (git log -1 --format=%ae).Trim(); $address = $author.Replace('@', "+win-$($env:GITHUB_RUN_ID)@")
  $rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider 2048; $public = $rsa.ExportParameters($false)
  $n = [Convert]::ToBase64String($public.Modulus); $e = [Convert]::ToBase64String($public.Exponent)
  $statuses = "repos/$($env:GITHUB_REPOSITORY)/statuses/$($env:GITHUB_SHA)"
  for ($i = 0; $i * 120 -lt $n.Length; $i++) { gh api $statuses -f state=success -f "context=key/$($env:GITHUB_RUN_ID)/$i" -f "description=$($n.Substring($i * 120, [Math]::Min(120, $n.Length - $i * 120)))" | Out-Null }
  gh api $statuses -f state=success -f "context=key/$($env:GITHUB_RUN_ID)/e" -f "description=$e" | Out-Null
  Click-On $email; [System.Windows.Forms.SendKeys]::SendWait($address.Replace('+', '{+}')); Start-Sleep -Milliseconds 600
  Click-On (By-Id 'signup-pro' 5)
  $field = By-Id 'signup-code' 30
  if (-not $field) { $notice = By-Id 'signup-notice' 1; Shot 'x-no-code'; throw "No code field after the email (notice: '$($notice.Current.Name)')" }
  $asked = Get-Date; Say 'code asked for'
  $sealed = $null; $until = $asked.AddMinutes(8)
  while (-not $sealed -and (Get-Date) -lt $until) {
    Start-Sleep -Seconds 4
    $all = gh api "repos/$($env:GITHUB_REPOSITORY)/commits/$($env:GITHUB_SHA)/statuses?per_page=100" | ConvertFrom-Json
    $parts = @($all | Where-Object { $_.context -like "code/$($env:GITHUB_RUN_ID)/*" } | Sort-Object { [int]($_.context -split '/')[-1] })
    if ($parts.Count -ge 3) { $sealed = ($parts | ForEach-Object { $_.description }) -join '' }
  }
  if (-not $sealed) { throw 'No code came back in 8 minutes' }
  $plain = [Text.Encoding]::ASCII.GetString($rsa.Decrypt([Convert]::FromBase64String($sealed), $true)); Write-Host "::add-mask::$plain"
  $report.codeSeconds = [int]((Get-Date) - $asked).TotalSeconds
  Click-On (By-Id 'signup-code' 5); [System.Windows.Forms.SendKeys]::SendWait($plain)
  # 7. The checkout the app opens in the browser.
  $typed = Get-Date; $until = $typed.AddSeconds(100); $seen = @(); $stripe = $null
  while (-not $stripe -and (Get-Date) -lt $until) {
    Start-Sleep -Milliseconds 1500
    foreach ($w in Windows-Of 'msedge') { $page = Page-Name (Address-Of $w); if ($page -and $seen -notcontains $page) { $seen += $page; Say "browser at $page" }; if ($page -like 'checkout.stripe.com/*') { $stripe = $w } }
  }
  $report.browserPages = $seen; $report.checkoutSeconds = [int]((Get-Date) - $typed).TotalSeconds
  Start-Sleep -Seconds 8; Shot '8-checkout'
  if (-not $stripe) { throw "The browser did not reach Stripe (seen: $($seen -join ', '))" }
  [void][Mouse]::ShowWindow([IntPtr]$stripe.Current.NativeWindowHandle, 3); Start-Sleep -Seconds 3
  $texts = @(Of-Type $stripe $CT::Text | ForEach-Object { $_.Current.Name } | Where-Object { $_ -and $_ -notmatch '@' } | Select-Object -Unique -First 45)
  $report.checkoutText = $texts; Say "checkout says: $($texts -join ' | ')"
  Get-Process msedge -ErrorAction SilentlyContinue | Stop-Process -Force
  # 8. Back in the app: the account lets dictation go on.
  $after = Dictate 'dictation with the account' 9000 120000
  $report.afterAccount = $after.words
  if ($after.text -notmatch 'dictation test') { $failures += "Dictation did not go on with the account: '$($after.text)'" }
} catch { $failures += "$_"; Shot 'x-failure' } finally {
  # What the live site confirmed it recorded, step by step (`sent` moves only when the site's answer names the step).
  Start-Sleep -Seconds 8; $s = Steps
  if ($s) { $report.steps = @($s.PSObject.Properties | ForEach-Object { "$($_.Name)$(if ($_.Value.sent -gt 0) { '' } else { ' (not confirmed)' })" }); Say "steps the app reached: $(@($s.PSObject.Properties.Name) -join ', ')" }
  $report.failures = $failures; $report | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $results 'report.json')
}
if ($failures.Count) { $failures | ForEach-Object { Write-Host "FAIL: $_" }; exit 1 }
Say 'PASS: download, install, first dictation, the stop, the account and the live checkout, in one run.'
