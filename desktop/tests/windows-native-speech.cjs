const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (process.platform !== 'win32') { console.log('SKIP: the Windows speech engine is tested on Windows.'); process.exit(0); }
const { createNativeSpeech } = require('../native-speech.cjs');
const config = require('../native-speech.json').windows;

function wav(bytes) {
  let offset = 12, rate = 16000, channels = 1, bits = 16, data = null;
  while (offset < bytes.length - 8) {
    const id = bytes.toString('ascii', offset, offset + 4), size = bytes.readUInt32LE(offset + 4);
    if (id === 'fmt ') { channels = bytes.readUInt16LE(offset + 10); rate = bytes.readUInt32LE(offset + 12); bits = bytes.readUInt16LE(offset + 22); }
    if (id === 'data') { data = bytes.subarray(offset + 8, offset + 8 + size); break; }
    offset += 8 + size + (size & 1);
  }
  assert.ok(data && bits === 16, 'a 16-bit sample');
  const frames = data.length / 2 / channels, pcm = new Float32Array(frames);
  for (let i = 0; i < frames; i++) pcm[i] = data.readInt16LE(i * 2 * channels) / 32768;
  if (rate === 16000) return pcm;
  const out = new Float32Array(Math.floor(frames * 16000 / rate));
  for (let i = 0; i < out.length; i++) {
    const at = i * rate / 16000, left = Math.floor(at), right = Math.min(left + 1, frames - 1);
    out[i] = pcm[left] + (pcm[right] - pcm[left]) * (at - left);
  }
  return out;
}
(async () => {
  const deadline = setTimeout(() => { console.error('FAIL: no result within 15 minutes'); process.exit(1); }, 15 * 60 * 1000);
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'yap-speech-'));
  let lastReport = 0;
  const speech = createNativeSpeech({ root: path.join(__dirname, '..'), cache, onProgress: value => {
    if (value.stage === 'model' && value.loaded !== undefined && Date.now() - lastReport > 5000) { lastReport = Date.now(); console.log(`downloading ${(value.loaded / 1e6).toFixed(0)} of ${(value.total / 1e6).toFixed(0)} MB`); }
  } });
  const capabilities = speech.capabilities();
  assert.equal(capabilities.available, false, 'Windows has no separate language detector');
  assert.equal(capabilities.primaryAvailable, true, 'speech.exe and its runtime are present');
  let started = Date.now();
  const ready = await speech.request({ engine: 'primary', operation: 'prepare', language: 'auto', languages: capabilities.languages });
  assert.equal(ready.ready, true);
  console.log(`prepared in ${Date.now() - started} ms (download and model load)`);
  const english = wav(fs.readFileSync(path.join(__dirname, 'fixtures', 'sandbox-dictation.wav')));
  const results = [];
  for (const [name, audio] of [['en (Yap sample)', english], ['en (again, warm)', english]]) {
    started = Date.now();
    const value = await speech.request({ engine: 'primary', operation: 'transcribe', audio, language: 'auto', languages: capabilities.languages });
    results.push({ name, text: value.text, inferenceMs: value.inferenceMs, wallMs: Date.now() - started, audioMs: Math.round(audio.length / 16) });
  }
  for (const language of ['de', 'fr', 'es']) {
    const response = await fetch(`https://huggingface.co/${config.model}/resolve/${config.revision}/test_wavs/${language}.wav`);
    assert.ok(response.ok, `sample ${language}`);
    const audio = wav(Buffer.from(await response.arrayBuffer()));
    started = Date.now();
    const value = await speech.request({ engine: 'primary', operation: 'transcribe', audio, language: 'auto', languages: capabilities.languages });
    results.push({ name: language, text: value.text, inferenceMs: value.inferenceMs, wallMs: Date.now() - started, audioMs: Math.round(audio.length / 16) });
  }
  for (const row of results) console.log(JSON.stringify(row));
  assert.match(results[0].text, /this is a voice dictation test\. my spoken words? stay on this device/i);
  assert.equal(results[1].text, results[0].text, 'a warm second run gives the same words');
  for (const row of results.slice(2)) assert.ok(row.text.trim().split(/\s+/).length >= 4, `${row.name} transcript`);
  const long = require('./fixtures/long-dictation.json');
  const { wordError, longestLeftOut } = require('./recognition-score.cjs');
  started = Date.now();
  const heard = await speech.request({ engine: 'primary', operation: 'transcribe', audio: wav(fs.readFileSync(path.join(__dirname, 'fixtures', long.file))), language: 'auto', languages: capabilities.languages });
  const longRow = { name: 'long dictation', seconds: long.seconds, wallMs: Date.now() - started, longestLeftOut: longestLeftOut(long.reference, heard.text), wordErrorRate: wordError(long.reference, heard.text).wordErrorRate };
  console.log(JSON.stringify(longRow));
  assert.ok(longRow.longestLeftOut < 10, `the long reading left out ${longRow.longestLeftOut} words in a row`);
  assert.ok(longRow.wordErrorRate < 0.08, `long reading word error rate ${longRow.wordErrorRate}`);
  speech.dispose();
  fs.rmSync(cache, { recursive: true, force: true });
  clearTimeout(deadline);
  console.log(`PASS: Parakeet on Windows transcribed the English, German, French and Spanish samples (warm English: ${results[1].inferenceMs} ms for ${results[1].audioMs} ms of audio) and a reading of ${Math.round(long.seconds)} s without leaving out a passage (${longRow.wallMs} ms).`);
})().catch(error => { console.error('FAIL:', error.stack || error); process.exit(1); });
