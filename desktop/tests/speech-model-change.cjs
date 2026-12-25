// An installed Windows app changes from the speech model it has to the current one without ever being without one:
// native-speech.cjs and speech-model-change.cjs on real folders, with a stand-in for speech.exe.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createNativeSpeech } = require('../native-speech.cjs');
const { createModelChange } = require('../speech-model-change.cjs');
const config = require('../native-speech.json').windows;
const previous = config.previous;
// The same names and folders, files of a few bytes.
[config, previous].forEach((version, v) => Object.values(version.files).forEach((file, i) => { file.bytes = 10 + v * 10 + i; }));
const turn = () => new Promise(resolve => setImmediate(resolve));
const until = async (test, what) => { for (let i = 0; i < 500; i++) { if (test()) return; await turn(); } assert.fail(`never: ${what}`); };
const folder = (cache, version) => path.join(cache, 'speech', version.revision, version.cacheDirectory);
const put = (cache, version, names = Object.values(version.files)) => { fs.mkdirSync(folder(cache, version), { recursive: true }); for (const file of names) fs.writeFileSync(path.join(folder(cache, version), file.filename), Buffer.alloc(file.bytes)); };
const whole = (cache, version) => Object.values(version.files).every(file => fs.existsSync(path.join(folder(cache, version), file.filename)));
// Whether the app finds a model it can dictate with at its start.
const ready = cache => { const change = createModelChange({ cache, windows: config }); return change.held(change.version()); };
const sound = new Float32Array(16000).fill(0.2);

// One run of the app: `helper(version, message)` answers as speech.exe would: 'ready' and words, 'crash', or 'silent'.
function session(cache, { helper = () => 'ok', gate = null, download = null } = {}) {
  const seen = { heardWith: [], loads: [], fetched: [], progress: [], failures: [], changes: [], alive: 0, most: 0 };
  const service = createNativeSpeech({ root: __dirname, cache, supported: true, windowsEngine: true, stallMs: 1000, retryMs: [1], wait: async () => {},
    onProgress: value => seen.progress.push(value), onFailure: reason => seen.failures.push(reason), onModelChange: value => seen.changes.push(value),
    prepareModel: async (file, directory, signal) => {
      const target = path.join(directory, file.filename);
      if (fs.statSync(target, { throwIfNoEntry: false })?.size === file.bytes) return target;
      seen.fetched.push(file.filename); await gate?.(file);
      if (download) await download(file, signal);
      fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(target, Buffer.alloc(file.bytes)); return target;
    },
    launch: (_binary, args) => {
      const version = args[0].includes(config.revision) ? 'current' : 'previous';
      assert.ok(args.every(file => file.includes(version === 'current' ? config.revision : previous.revision)), 'one model, never a mix');
      const child = new EventEmitter(); seen.alive++; seen.most = Math.max(seen.most, seen.alive); seen.loads.push(version);
      Object.assign(child, { pid: seen.loads.length, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() { if (!this.dead) { this.dead = true; seen.alive--; } } });
      child.stdin.on('data', data => { for (const line of data.toString().split('\n').filter(Boolean)) {
        const message = JSON.parse(line), act = helper(version, message, seen);
        if (act === 'crash') { child.kill(); setImmediate(() => child.emit('exit', 1, null)); continue; }
        if (act === 'silent') continue;
        if (message.operation === 'prepare') { child.stdout.write(JSON.stringify(act === 'refuse' ? { id: message.id, error: 'The speech model could not be loaded. Please retry.' } : { id: message.id, ready: true }) + '\n'); continue; }
        seen.heardWith.push(version);
        const text = act === 'blank' ? '' : version;
        child.stdout.write(JSON.stringify({ id: message.id, text, tokens: text ? [` ${text}`] : [], timestamps: text ? [0.1] : [], inferenceMs: 1 }) + '\n');
      } });
      return child;
    } });
  const prepare = () => service.request({ engine: 'primary', operation: 'prepare', language: 'auto', languages: ['en'] });
  const dictate = async () => (await service.request({ engine: 'primary', operation: 'transcribe', audio: sound, language: 'en', languages: ['en'] })).text.trim();
  return { service, seen, prepare, dictate };
}
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'yap-model-change-'));

(async () => {
  {
    const cache = fresh(), { service, seen, prepare, dictate } = session(cache);
    assert.equal(ready(cache), false);
    await prepare(); assert.equal(await dictate(), 'current');
    assert.equal(await service.improve(), null, 'nothing to improve');
    assert.equal(seen.fetched.length, 4); assert.ok(!fs.existsSync(folder(cache, previous)), 'the previous model is never fetched');
    service.dispose();
    console.log('PASS: a new install fetches the current model alone and dictates with it.');
  }
  {
    const cache = fresh(); put(cache, previous);
    let open; const gate = () => new Promise(resolve => { open = resolve; });
    const { service, seen, prepare, dictate } = session(cache, { gate });
    assert.equal(ready(cache), true, 'the app does not say its model is missing');
    assert.equal(await service.improve(), null, 'not before its own model is loaded');
    assert.equal(service.behind(), false); await prepare(); assert.equal(service.behind(), true); assert.equal(await dictate(), 'previous');
    const shown = seen.progress.length, fetching = service.improve();
    assert.equal(service.improve(), fetching, 'one download');
    await until(() => open, 'the download starts');
    assert.equal(await dictate(), 'previous', 'dictation goes on during the download');
    for (let i = 0; i < 4; i++) { await until(() => open, 'the next file'); const next = open; open = null; next(); }
    assert.equal(await fetching, 'fetched');
    assert.equal(seen.progress.length, shown, 'nothing on screen about it'); assert.deepEqual(seen.failures, []);
    assert.equal(await dictate(), 'previous', 'a loaded model stays until it is unloaded');
    service.dispose();
    for (let i = 0; i < config.provenWords; i++) { assert.ok(whole(cache, previous), 'kept until the new one has proved itself'); assert.equal(await dictate(), 'current'); }
    await until(() => seen.changes.includes('cleaned'), 'the old files go'); assert.ok(!fs.existsSync(path.join(cache, 'speech', previous.revision)));
    assert.equal(seen.most, 1, 'never two models in memory'); assert.ok(whole(cache, config));
    assert.deepEqual(seen.changes, ['fetched', 'changed', 'cleaned']); service.dispose();
    const later = session(cache); assert.equal(later.service.behind(), false); assert.equal(await later.dictate(), 'current'); assert.equal(later.seen.fetched.length, 0); assert.equal(await later.service.improve(), null); later.service.dispose();
    console.log('PASS: an installed app dictates with the model it has, changes over between two dictations, and only then deletes the old one.');
  }
  {
    const cache = fresh(); put(cache, previous);
    let broken = true;
    const { service, seen, dictate } = session(cache, { download: async file => { if (broken && file.filename.startsWith('decoder')) throw Object.assign(new Error('offline'), { reason: 'network', retryable: true }); } });
    assert.equal(await dictate(), 'previous');
    assert.equal(await service.improve(), 'network'); service.dispose();
    assert.equal(await dictate(), 'previous', 'a download that failed leaves everything as it was'); assert.deepEqual(seen.failures, []);
    broken = false; const before = seen.fetched.length; assert.equal(await service.improve(), 'fetched');
    assert.ok(!seen.fetched.slice(before).includes('encoder.int8.onnx'), 'the file that arrived is not fetched again');
    service.dispose(); assert.equal(await dictate(), 'current'); service.dispose();
    // Quit half way: the next start finds the current model incomplete and dictates with the previous one.
    const half = fresh(); put(half, previous); put(half, config, [config.files.encoder]);
    const next = session(half); assert.equal(ready(half), true); assert.equal(await next.dictate(), 'previous'); next.service.dispose();
    // Quit after the download: the next start begins with the current model.
    const both = fresh(); put(both, previous); put(both, config);
    const start = session(both); assert.equal(await start.dictate(), 'current'); assert.ok(whole(both, previous)); start.service.dispose();
    console.log('PASS: a download that fails or is cut off changes nothing, and goes on from what arrived.');
  }
  for (const [how, helper] of [['ends while loading', (v, m) => v === 'current' && m.operation === 'prepare' ? 'crash' : 'ok'], ['does not load', (v, m) => v === 'current' && m.operation === 'prepare' ? 'refuse' : 'ok'],
    ['ends inside a dictation', (v, m) => v === 'current' && m.operation === 'transcribe' ? 'crash' : 'ok']]) {
    const cache = fresh(); put(cache, previous); put(cache, config);
    for (let run = 1; run <= config.maximumTries; run++) {
      const { service, seen, prepare, dictate } = session(cache, { helper });
      await Promise.all([prepare(), prepare()]); assert.equal(await dictate(), 'previous', `${how}: the previous model hears that same recording`);
      assert.equal(await dictate(), 'previous'); assert.equal(await service.improve(), null, 'and stays for this session');
      assert.deepEqual(seen.failures, [], 'no failure on screen or in the setup report'); assert.deepEqual(seen.changes, ['returned']); assert.equal(seen.most, 1);
      service.dispose();
    }
    const after = session(cache); assert.equal(await after.dictate(), 'previous'); assert.deepEqual(after.seen.loads, ['previous'], 'this install stays with the model that works'); after.service.dispose();
    assert.ok(whole(cache, previous));
  }
  console.log('PASS: a new model that does not load, ends or fails inside a dictation gives way to the previous one with that same recording, and after three such sessions for good.');
  {
    const cache = fresh(); put(cache, previous); put(cache, config);
    const { service, seen, prepare, dictate } = session(cache, { helper: (_v, m, s) => m.operation === 'transcribe' && s.quiet ? 'blank' : m.operation === 'prepare' && s.hold ? 'silent' : 'ok' });
    seen.hold = true; const loading = prepare(); await until(() => seen.loads.length, 'loading'); const stopped = assert.rejects(loading, /Cancelled/); service.dispose(); await stopped;
    seen.hold = false; seen.quiet = true; for (let i = 0; i < config.provenWords + 2; i++) assert.equal(await dictate(), '');
    assert.ok(whole(cache, previous), 'blank recordings prove nothing'); assert.deepEqual(seen.changes, [], 'a stop is no failure of the model');
    await assert.rejects(service.request({ engine: 'primary', operation: 'transcribe', audio: new Float32Array(), language: 'en' }), /Invalid/);
    seen.quiet = false; assert.equal(await dictate(), 'current'); service.dispose();
    console.log('PASS: a stopped load, a blank recording and a refused request say nothing about the model.');
  }
})().catch(error => { console.error('FAIL:', error); process.exitCode = 1; });
