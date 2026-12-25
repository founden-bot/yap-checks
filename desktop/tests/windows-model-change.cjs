const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
if (process.platform !== 'win32') { console.log('SKIP: the Windows speech engine is tested on Windows.'); process.exit(0); }
const { createNativeSpeech } = require('../native-speech.cjs');
const { prepareSpeechModel } = require('../speech-model-cache.cjs');
const { wordError } = require('./recognition-score.cjs');
const pins = require('../native-speech.json'), config = pins.windows, previous = config.previous;
const root = path.join(__dirname, '..'), corpus = require('./fixtures/fleurs-model-change.json');
const recordings = process.argv[2];
function wav(file) {
  const bytes = fs.readFileSync(file); let offset = 12, format = 1, bits = 16;
  while (offset < bytes.length - 8) {
    const id = bytes.toString('ascii', offset, offset + 4), size = bytes.readUInt32LE(offset + 4), at = offset + 8;
    if (id === 'fmt ') { format = bytes.readUInt16LE(at); bits = bytes.readUInt16LE(at + 14); assert.equal(bytes.readUInt32LE(at + 4), 16000); }
    if (id === 'data') { const n = Math.floor(Math.min(size, bytes.length - at) / (bits / 8)); return Float32Array.from({ length: n }, (_, i) => format === 3 ? bytes.readFloatLE(at + i * 4) : bits === 32 ? bytes.readInt32LE(at + i * 4) / 2147483648 : bytes.readInt16LE(at + i * 2) / 32768); }
    offset = at + size + (size & 1);
  }
  throw new Error('no sound in ' + file);
}
const folder = (cache, version) => path.join(cache, 'speech', version.revision, version.cacheDirectory);
const fetchAll = async (version, directory) => { for (const file of Object.values(version.files)) await prepareSpeechModel({ model: version.model, revision: version.revision, mirrors: pins.downloadMirrors, ...file }, directory, new AbortController().signal, () => {}); };
const memory = pid => { try { return Math.round(Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).PeakWorkingSet64`], { encoding: 'utf8' })) / 1048576); } catch { return null; } };
const english = wav(path.join(__dirname, 'fixtures', 'sandbox-dictation.wav')), long = require('./fixtures/long-dictation.json');
const SAID = /this is a voice dictation test\. my spoken words? stay on this device/i;

function session(cache) {
  const changes = [], failures = [], progress = [];
  const speech = createNativeSpeech({ root, cache, onProgress: value => progress.push(value), onFailure: reason => failures.push(reason), onModelChange: value => changes.push(value) });
  const dictate = async (audio = english, language = 'auto') => { const started = Date.now(); const value = await speech.request({ engine: 'primary', operation: 'transcribe', audio, language, languages: pins.languages }); return { text: value.text.trim(), ms: Date.now() - started }; };
  const prepare = async () => { const started = Date.now(); await speech.request({ engine: 'primary', operation: 'prepare', language: 'auto', languages: pins.languages }); return Date.now() - started; };
  return { speech, changes, failures, progress, dictate, prepare };
}
async function accuracy(app, name) {
  if (!recordings) return;
  const by = {};
  for (const row of corpus.rows) {
    const heard = await app.dictate(wav(path.join(recordings, `${row.id}.wav`)));
    const score = wordError(row.reference, heard.text), total = by[row.language] ??= { wrong: 0, words: 0, ms: 0 };
    const words = row.reference.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu).length;
    total.wrong += Math.round(score.wordErrorRate * words); total.words += words; total.ms += heard.ms;
  }
  console.log(name, JSON.stringify(Object.fromEntries(Object.entries(by).map(([language, t]) => [language, `${(100 * t.wrong / t.words).toFixed(1)}% of ${t.words} words, ${Math.round(t.ms / 12)} ms each`]))));
  return by;
}
(async () => {
  const asked = spawnSync(path.join(root, 'native', 'bin', `win32-${process.arch}`, 'store.exe'), ['connection'], { encoding: 'utf8', timeout: 15000 });
  console.log('connection', os.version(), asked.status, asked.stdout.trim(), asked.stderr.trim());
  const connection = JSON.parse(asked.stdout);
  if (/server/i.test(os.version()) && connection.event === 'error') console.log('no answer on this server'); else { assert.equal(connection.event, 'connection'); assert.equal(connection.metered, false); }
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'yap-model-change-'));
  let started = Date.now(); await fetchAll(previous, folder(cache, previous)); console.log(`the model before: fetched in ${Date.now() - started} ms`);
  let app = session(cache);
  assert.equal(app.speech.downloaded(), true, 'the app has a model to dictate with');
  const loadBefore = await app.prepare(); assert.match((await app.dictate()).text, SAID);
  const before = await accuracy(app, 'before');
  const memoryBefore = memory(app.speech.pid);
  started = Date.now(); const fetching = app.speech.improve(); let during = 0;
  while (await Promise.race([fetching.then(() => false), new Promise(resolve => setTimeout(() => resolve(true), 1500))])) { assert.match((await app.dictate()).text, SAID); during++; }
  assert.equal(await fetching, 'fetched'); console.log(`the current model: fetched in ${Date.now() - started} ms with ${during} dictations meanwhile`);
  assert.match((await app.dictate()).text, SAID); assert.deepEqual(app.changes, ['fetched']);
  app.speech.dispose(); // as after ten idle minutes
  const loadAfter = await app.prepare(); assert.deepEqual(app.changes, ['fetched', 'changed']);
  assert.match((await app.dictate()).text, SAID);
  const longText = await app.dictate(wav(path.join(__dirname, 'fixtures', long.file)));
  const { longestLeftOut } = require('./recognition-score.cjs');
  console.log('a reading of almost four minutes', JSON.stringify({ ms: longText.ms, leftOut: longestLeftOut(long.reference, longText.text), wordErrorRate: wordError(long.reference, longText.text).wordErrorRate }));
  assert.ok(longestLeftOut(long.reference, longText.text) < 10); assert.ok(wordError(long.reference, longText.text).wordErrorRate < 0.08);
  const after = await accuracy(app, 'after');
  if (after) for (const language of Object.keys(after)) assert.ok(after[language].wrong <= before[language].wrong + 2, `${language} is no worse`);
  for (let i = 0; i < config.provenWords; i++) await app.dictate();
  console.log(JSON.stringify({ loadBefore, loadAfter, memoryBefore, memoryAfter: memory(app.speech.pid) }));
  for (let i = 0; i < 100 && !app.changes.includes('cleaned'); i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(app.changes, ['fetched', 'changed', 'cleaned']); assert.ok(!fs.existsSync(path.join(cache, 'speech', previous.revision))); assert.deepEqual(app.failures, []);
  app.speech.dispose();
  app = session(cache); assert.match((await app.dictate()).text, SAID); app.speech.dispose();
  console.log('PASS: the installed app dictated with its model throughout, changed over, and deleted the old files.');
  await fetchAll(previous, folder(cache, previous));
  const encoder = path.join(folder(cache, config), config.files.encoder.filename), bytes = crypto.randomBytes(1 << 20);
  fs.writeFileSync(encoder, bytes); Object.assign(config.files.encoder, { bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  fs.rmSync(path.join(cache, 'speech', 'model-change.json'));
  app = session(cache); const saved = await app.dictate(); assert.match(saved.text, SAID); assert.deepEqual(app.changes, ['returned']); assert.deepEqual(app.failures, []);
  console.log(`PASS: a model that does not load gave way to the one before it, which heard that same recording (${saved.ms} ms in all).`);
  app.speech.dispose(); await new Promise(resolve => setTimeout(resolve, 500)); fs.rmSync(cache, { recursive: true, force: true, maxRetries: 5 });
})().catch(error => { console.error('FAIL:', error.stack || error); process.exit(1); });
