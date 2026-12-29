# Only for the disposable Windows runner. No existing profile is used.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'GitHub-hosted runner required' }
$dir = Join-Path $env:APPDATA 'Yap'
if (Test-Path $dir) { throw 'Expected a fresh profile' }
New-Item -ItemType Directory -Force "$env:ProgramData\Yap" | Out-Null
Set-Content "$env:ProgramData\Yap\test-machine" 'GitHub Actions test runner'
$release = Get-Content ./release.json -Raw | ConvertFrom-Json
$installer = Join-Path $env:RUNNER_TEMP $release.filename
curl.exe -fsSL --retry 2 -o $installer $release.url
if ($LASTEXITCODE -ne 0 -or (Get-FileHash $installer).Hash -ne $release.sha256) { throw 'Installer mismatch' }
Write-Host "Verified $($release.filename) $($release.sha256)"
$install = Start-Process $installer -ArgumentList '/S' -Wait -PassThru
if ($install.ExitCode -ne 0) { throw 'Install failed' }
$exe = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'Yap.exe' -Recurse | Select-Object -First 1 -ExpandProperty FullName
if (-not $exe) { throw 'Yap not installed' }
$appFiles = Join-Path (Split-Path $exe) 'resources\app'
function Stop-TestApp {
  Get-Process Yap, hotkeys, speech -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
}
function Read-Step($name,[int]$seconds) {
  $until = (Get-Date).AddSeconds($seconds)
  do {
    $file = Join-Path $dir 'app-steps.json'
    if (Test-Path $file) {
      $steps = (Get-Content $file -Raw | ConvertFrom-Json).steps
      if ($steps.$name) { return $steps }
    }
    Start-Sleep -Milliseconds 150
  } while ((Get-Date) -lt $until)
  throw "No $name within $seconds seconds. Steps: $($steps.PSObject.Properties.Name -join ', ')"
}
Stop-TestApp
$stock = @{}
foreach ($f in 'main.js','overlay.html') { $stock[$f]=[IO.File]::ReadAllBytes((Join-Path $appFiles $f)) }
function Restore-TestFiles {
  foreach ($f in $stock.Keys) { [IO.File]::WriteAllBytes((Join-Path $appFiles $f), $stock[$f]) }
}
$times = @{}
foreach ($v in 'before','candidate','stock') {
  Restore-TestFiles
  foreach ($f in 'app-steps.json','speech-setup.json') { Remove-Item (Join-Path $dir $f) -ErrorAction SilentlyContinue }
  node ./apply.cjs $appFiles $v
  if ($LASTEXITCODE -ne 0) { throw 'Unexpected app source' }
  $start = [DateTimeOffset]::UtcNow
  Start-Process $exe -ArgumentList '--mute-audio' | Out-Null
  $steps = Read-Step 'speech_started' 65
  $ms = [Math]::Round(([DateTimeOffset]::Parse($steps.speech_started.at) - $start).TotalMilliseconds)
  $times[$v]=$ms
  Write-Host "$v speech preparation requested after $ms ms"
  if ($v -ne 'before') {
    $ready = Read-Step 'speech_ready' 470
    Write-Host "$v speech ready after $([Math]::Round(([DateTimeOffset]::Parse($ready.speech_ready.at)-$start).TotalMilliseconds)) ms"
  }
  Stop-TestApp
}
# The unmodified app now has its model. Block all its executables before synthesizing a new clip.
if ((Get-NetFirewallProfile | Where-Object { $_.Enabled -ne 'True' })) { throw 'Firewall is not enabled on all profiles' }
$bin = @(Get-ChildItem (Split-Path $exe) -Filter '*.exe' -Recurse)
if (!($bin.Name -contains 'Yap.exe') -or !($bin.Name -contains 'speech.exe')) { throw 'Expected speech and desktop app' }
foreach ($program in $bin) {
  $rule = New-NetFirewallRule -DisplayName "Offline test $($program.Name)" -Program $program.FullName -Direction Outbound -Action Block -Profile Any -Enabled True
  $active = Get-NetFirewallRule -PolicyStore ActiveStore -Name $rule.Name
  if ($active.Action -ne 'Block' -or $active.Enabled -ne 'True') { throw 'Missing block rule' }
  Write-Host "Blocked outbound: $($program.Name)"
}
$wav = Join-Path $env:RUNNER_TEMP 'test.wav'
Add-Type -AssemblyName System.Speech
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.SelectVoiceByHints('NotSet','NotSet',0,[System.Globalization.CultureInfo]'en-US')
$voice.SetOutputToWaveFile($wav,$fmt)
$sentence = 'Please review the contract and check the invoice before Friday.'
# Pad one complete utterance so the virtual microphone cannot loop into another.
$prompt = New-Object System.Speech.Synthesis.PromptBuilder
$prompt.AppendBreak([TimeSpan]::FromMilliseconds(300))
$prompt.AppendText($sentence)
$prompt.AppendBreak([TimeSpan]::FromSeconds(8))
$voice.Speak($prompt)
$voice.Dispose()
Write-Host "Synthetic input: $sentence"
if ((Get-Item $wav).Length -lt 256000) { throw 'Audio shorter than expected' }
foreach ($mode in 'stock','fixed') {
  Restore-TestFiles
  node ./apply.cjs $appFiles $mode
  if ($LASTEXITCODE -ne 0) { throw 'Unexpected app source' }
  Write-Host "Dictating with $mode"
  Start-Process $exe -ArgumentList '--mute-audio','--use-fake-device-for-media-stream',"--use-file-for-fake-audio-capture=$wav" | Out-Null
Start-Sleep -Seconds 14
$output = & powershell.exe -NoProfile -NonInteractive -File ./windows-desktop.ps1 -Scenario dictate -HoldMs 6500 -WaitMs 90000 2>&1 | Out-String
Stop-TestApp
Write-Host $output
$line = ($output -split "\r?\n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
if (-not $line) { throw 'No Notepad result' }
$result = $line.Substring(7) | ConvertFrom-Json
if ($result.error -or !$result.notepadFront -or $result.text.Trim() -ne $sentence) { throw 'Check actual dictation in Notepad' }
Write-Host 'PASS exact sentence in Notepad with outbound firewall rules on.'
  Get-Process Notepad -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
if ($times.before -lt 20000 -or $times.candidate -ge 10000) { throw 'Delayed-listener regression check failed' }
Write-Host 'PASS speech setup started before retry in the candidate only with a delayed listener.'
