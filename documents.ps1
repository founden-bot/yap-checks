# Disposable test machine only. Ctrl+Win records a WAV instead of a live microphone.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:YAP_APP_STEPS -ne 'off') { throw 'CI only' }
if ($env:YAP_CI_APP -notin @('released','candidate')) { throw 'Select the released or candidate app' }
$candidate = $env:YAP_CI_APP -eq 'candidate'
$dir = (New-Item -ItemType Directory -Force "$PWD\out").FullName
$profileDir = "$env:APPDATA\Yap"
if (Test-Path $profileDir) { throw 'A clean test profile is required' }
New-Item -ItemType Directory -Force "$env:ProgramData\Yap" | Out-Null
Set-Content "$env:ProgramData\Yap\test-machine" 'GitHub Actions test runner'
$release = Get-Content release.json -Raw | ConvertFrom-Json
curl.exe -fsSL --retry 2 $release.url -o install.exe
if ((Get-FileHash install.exe).Hash -ne $release.sha256) { throw 'Installer mismatch' }
$setup = Start-Process "$PWD\install.exe" -ArgumentList '/S' -Wait -PassThru
if ($setup.ExitCode -ne 0) { throw 'Install failed' }
$exe = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Filter 'Yap.exe' -Recurse | Select-Object -First 1 -ExpandProperty FullName
$install = Join-Path (Split-Path $exe) 'resources\app'
function Stop-TestApp {
  Get-Process -Name Yap,hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
}
Stop-TestApp
$license = Get-Content "$install\license-config.json" -Raw | ConvertFrom-Json
$license.launched = $false
if ($candidate) { $license.steps = Get-Content steps.json -Raw | ConvertFrom-Json }
[IO.File]::WriteAllText("$install\license-config.json",($license | ConvertTo-Json -Depth 10))
$stepsFile = "$profileDir\app-steps.json"
$words = "$profileDir\custom-words.json"
$expected = "Krist$([char]0xf3)fer"
Add-Type -AssemblyName System.Speech,System.Windows.Forms
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.SelectVoiceByHints('NotSet','NotSet',0,[System.Globalization.CultureInfo]'en-US')
function Write-Sample([string]$name,[string]$phrase) {
  $voice.SetOutputToWaveFile("$PWD\$name.wav",$format)
  $voice.Speak($phrase)
  $voice.SetOutputToNull()
  Write-Host "Spoken: $phrase"
}
Write-Sample 'brief' 'Please ask Christopher about the North Star launch on Tuesday.'
Write-Sample 'later' 'Please ask Christopher about the North Star report on Friday.'
$voice.Dispose()
# Chromium loops a short fake input. End each clip in silence beyond the release of the key.
foreach ($sample in @('brief','later')) {
  python -c "import wave; p='$sample.wav'; f=wave.open(p,'rb'); meta=f.getparams(); buf=f.readframes(meta.nframes); f.close(); g=wave.open(p,'wb'); g.setparams(meta); g.writeframes(bytes(22400)+buf+bytes(96000)); g.close()"
  if ($LASTEXITCODE -ne 0) { throw 'Cannot pad the sample' }
}
function Start-TestApp([string]$sample) {
  Start-Process $exe -ArgumentList '--mute-audio','--use-fake-device-for-media-stream',"--use-file-for-fake-audio-capture=$PWD\$sample.wav"
  $until = (Get-Date).AddMinutes(5)
  $startup = (Get-Date).AddSeconds(50)
  do {
    Start-Sleep -Seconds 2
    if (Test-Path $stepsFile) { $steps = (Get-Content $stepsFile -Raw | ConvertFrom-Json).steps }
    if ((Get-Date) -gt $startup -and !$steps.opened) { throw 'Application startup did not complete' }
    if ($steps.speech_ready -and (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 6; return }
  } while ((Get-Date) -lt $until)
  throw "No speech engine: $($steps.PSObject.Properties.Name -join ', ')"
}
function Write-Document([string]$name,[string]$sample,[string]$app) {
  $hold = [int](((Get-Item "$sample.wav").Length - 44)/32 - 2000)
  $doc = Join-Path $dir $name
  if ($app -eq 'wordpad') {
    [IO.File]::WriteAllText($doc,'{\rtf1\ansi\deff0{\fonttbl{\f0 Segoe UI;}}\f0\fs28 }')
  } else { [IO.File]::WriteAllText($doc,'',[Text.Encoding]::Unicode) }
  $out = & powershell.exe -NoProfile -NonInteractive -File ./drive.ps1 -Scenario dictate -HoldMs $hold -WaitMs 90000 -ShotDir $dir -InputExe $app -TextBase64 $doc 2>&1 | Out-String
  $line = ($out -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
  if (-not $line) { throw "No result: $out" }
  Write-Host "$name $line"
  $r = $line.Substring(7) | ConvertFrom-Json
  if ($r.error -or !$r.notepadFront -or !$r.text) { throw "Dictation failed: $line" }
  Move-Item "$dir\typed.png" "$dir\$name.png"
  if ($app -eq 'wordpad') {
    $rich = New-Object System.Windows.Forms.RichTextBox
    $rich.LoadFile($doc)
    $text = $rich.Text
    $rich.Dispose()
  } else { $text = [IO.File]::ReadAllText($doc) }
  Write-Host "Reopened $name = $text"
  if (!$text.Trim() -or $text.Trim() -ne $r.text.Trim()) { throw "File differs from editor" }
  return $text.Trim()
}
try {
  if ($candidate) { Copy-Item ./candidate/* $install -Force }
  [IO.File]::AppendAllText("$install\control-center.js",[IO.File]::ReadAllText("$PWD\teach.js"))
  Start-TestApp 'brief'
  $before = Write-Document 'draft.txt' 'brief' 'notepad'
  if ($before -notmatch 'ask (.+?) about' -or $before.Contains($expected) -or $before.Contains('NorthStar')) { throw 'This sample needs two teachable spellings' }
  $heard = $Matches[1]
  if ($candidate) {
    python -B -c "from pathlib import Path;import os,yap_core;print(yap_core.add_custom_words(Path(os.environ['APPDATA'])/'Yap',['NorthStar']))"
    if ($LASTEXITCODE -ne 0) { throw 'Writer save failed' }
  }
  # The test drives History and the normal correction form when the window opens.
  Start-Process $exe
  $until = (Get-Date).AddSeconds(30)
  do {
    Start-Sleep -Seconds 1
    if (!(Test-Path $words)) { continue }
    $list = (Get-Content $words -Raw -Encoding UTF8 | ConvertFrom-Json).words
    if ($list.word -ccontains $expected -and $list.word -ccontains 'NorthStar' -and ($list | Where-Object { $_.word -ceq $expected }).heard.Count -ge 1) { break }
  } while ((Get-Date) -lt $until)
  Write-Host "Saved: $($list | ConvertTo-Json -Compress)"
  if ($list.word -cnotcontains $expected -or $list.word -cnotcontains 'NorthStar' -or ($list | Where-Object { $_.word -ceq $expected }).heard -notcontains $heard) { throw 'Both spellings must be on disk' }
  Start-Sleep -Seconds 1
  if ($candidate) {
    $copy = Get-Clipboard -Raw
    Write-Host "Corrected copy: $copy"
    if (!$copy.Contains($expected) -or !$copy.Contains('NorthStar')) { throw 'Copy must contain the reviewed spellings' }
  }
  $note = Write-Document 'brief.txt' 'brief' 'notepad'
  $letter = Write-Document 'brief.rtf' 'brief' 'wordpad'
  Stop-TestApp
  Start-TestApp 'later'
  $later = Write-Document 'report.rtf' 'later' 'wordpad'
  $back = Write-Document 'report.txt' 'later' 'notepad'
  foreach ($written in @($note,$letter,$later,$back)) {
    if (!$written.Contains($expected) -or !$written.Contains('NorthStar')) { throw "Missed a saved word: $written" }
  }
  if ($later -notmatch 'report' -or $note -notmatch 'launch') { throw 'The two sessions must have different content' }
  $signals = (Get-Content $stepsFile -Raw | ConvertFrom-Json).steps
  if ($candidate -and ($signals.words_history_saved.times -ne 1 -or $signals.words_delivered.times -ne 4 -or $signals.words_returned.times -ne 1)) { throw 'Unexpected delivered spelling counts' }
  Write-Host 'PASS: both spellings in both documents, again after restart and in reverse order'
} finally {
  if (Test-Path $stepsFile) { $steps = (Get-Content $stepsFile -Raw | ConvertFrom-Json).steps; $steps | ConvertTo-Json -Depth 5 | Set-Content "$dir/steps.json"; Write-Host ($steps.PSObject.Properties.Name -join ' ') }
  Stop-TestApp
}
