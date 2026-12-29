# The spoken sentences the Windows tests play in place of a microphone, made on the test machine by the voice Windows
# brings along. No recording is kept in this repository. 16 kHz, mono, 16 bit: what the tests' timing expects.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$fixtures = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\tests\fixtures')
New-Item -ItemType Directory -Force (Join-Path $fixtures 'screenshots') | Out-Null
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.GetInstalledVoices() | ForEach-Object { Write-Host "voice: $($_.VoiceInfo.Name) $($_.VoiceInfo.Culture)" }
$voice.SelectVoiceByHints('NotSet', 'NotSet', 0, [System.Globalization.CultureInfo]'en-US')
$sentences = [ordered]@{
  'sandbox-dictation.wav' = 'This is a voice dictation test. My spoken words stay on this device.'
  'screenshots\1.wav' = 'Can we move our call to Thursday at ten? I will send the notes before then.'
  'screenshots\2.wav' = 'Thanks for the quick reply. The new plan looks good to me.'
  'screenshots\3.wav' = 'Please book the early train, and bring the signed papers with you.'
}
foreach ($name in $sentences.Keys) {
  $file = Join-Path $fixtures $name
  $voice.SetOutputToWaveFile($file, $format)
  $voice.Speak($sentences[$name])
  $voice.SetOutputToNull()
  Write-Host "$name $((Get-Item $file).Length) bytes"
}
# A numbered text of about six minutes for Long record (tests\windows-long-record.ps1): every point once and in order
# shows that nothing was lost or doubled. long-record.json says how long one point takes.
$file = Join-Path $fixtures 'long-record.wav'
$things = 'garden', 'river', 'kitchen', 'station', 'library', 'mountain', 'window'
$words = 'quiet', 'open', 'bright', 'empty', 'warm'
$points = 130
$text = (1..$points | ForEach-Object { "Point $_, the $($things[$_ % 7]) is $($words[$_ % 5])." }) -join ' '
$voice.SetOutputToWaveFile($file, $format)
$voice.Speak($text)
$voice.SetOutputToNull()
$seconds = ((Get-Item $file).Length - 44) / 32000
@{ points = $points; seconds = $seconds; pointSeconds = $seconds / $points } | ConvertTo-Json | Set-Content (Join-Path $fixtures 'long-record.json')
Write-Host "long-record.wav $points points in $([math]::Round($seconds)) s"
$voice.Dispose()
