const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const config = require('./native-speech.json');
const platform = require('./platform.cjs');
const { hearRecording } = require('./long-dictation.cjs');

async function prepareWindowsModel(windows, directory, signal, progress, prepareModel) {
  const files = Object.values(windows.files), total = files.reduce((sum, file) => sum + file.bytes, 0);
  const paths = {};
  let done = 0;
  for (const [role, file] of Object.entries(windows.files)) {
    paths[role] = await prepareModel({ model: windows.model, revision: windows.revision, mirrors: config.downloadMirrors, ...file }, directory, signal,
      value => progress({ ...value, loaded: done + (value.loaded || 0), total }));
    done += file.bytes;
  }
  return [paths.encoder, paths.decoder, paths.joiner, paths.tokens];
}

async function downloadResuming(start, { signal, stallMs, retryMs, progress, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  let furthest = 0, misses = 0;
  for (;;) {
    const attempt = new AbortController();
    const cancel = () => attempt.abort();
    signal.addEventListener('abort', cancel);
    let stalled = null, reached = 0;
    const watch = () => { clearTimeout(stalled); stalled = setTimeout(() => attempt.abort(), stallMs); };
    try {
      watch();
      return await start(attempt.signal, value => { watch(); reached = Math.max(reached, value.loaded || 0); progress(value); });
    } catch (error) {
      if (signal.aborted) throw error;
      const stall = attempt.signal.aborted;
      if (!stall && error.retryable === false) throw error;
      if (reached > furthest) { furthest = reached; misses = 0; } else misses += 1;
      if (misses > retryMs.length) throw Object.assign(error, { reason: stall ? 'network' : error.reason || 'network' });
      await wait(retryMs[Math.max(0, misses - 1)]);
      if (signal.aborted) throw error;
    } finally { clearTimeout(stalled); signal.removeEventListener('abort', cancel); }
  }
}

function createSpeechProcess({ root, cache, onProgress = () => {}, onFailure = () => {}, launch = spawn, supported, kind = 'primary', prepareModel = require('./speech-model-cache.cjs').prepareSpeechModel,
  windowsEngine = platform.WINDOWS, onModelChange = () => {}, stallMs = config.downloadStallMs, retryMs = config.downloadRetryMs, wait } = {}) {
  const detector = kind === 'language';
  const reportProgress = value => onProgress({ ...value, engine: kind });
  const windows = windowsEngine && !detector;
  const change = windows ? require('./speech-model-change.cjs').createModelChange({ cache, windows: config.windows, onChange: onModelChange }) : null;
  const model = detector ? config.languageDetection : windows ? null : config;
  const version = () => change?.version() ?? model;
  const binary = windows ? platform.helper(root, 'speech') : path.join(root, detector ? 'native/bin/language' : 'native/bin/speech');
  const available = supported ?? (windows ? fs.existsSync(binary)
    : process.platform === 'darwin' && Number(require('node:os').release().split('.')[0]) >= version().minimumMacOS + 9 && fs.existsSync(binary));
  const directory = () => path.join(cache, 'speech', version().revision, detector ? 'whisper-turbo' : version().cacheDirectory);
  let child = null, nextId = 0, output = '', preparing = null, fetching = null, modelFile = null, hearings = 0, cancelledHearing = 0;
  const pending = new Map();
  function dispose(message = 'Cancelled', fault = false) {
    const previous = child; child = null; output = ''; preparing = null;
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(Object.assign(new Error(message), { fault })); }
    pending.clear();
    previous?.kill('SIGKILL');
  }
  const failed = cause => { if (!change?.onTrial()) onFailure(cause, kind); };
  function fetchModel() {
    if (modelFile) return Promise.resolve(modelFile);
    if (fetching) return fetching;
    const wanted = version(), folder = directory();
    const attempt = (signal, progress) => windows ? prepareWindowsModel(wanted, folder, signal, progress, prepareModel)
      : prepareModel({ ...wanted, mirrors: config.downloadMirrors }, folder, signal, progress);
    const job = downloadResuming(attempt, { signal: new AbortController().signal, stallMs, retryMs, progress: reportProgress, wait })
      .then(file => { modelFile = file; return file; })
      .catch(error => { onFailure(error.reason || 'network', kind); throw error; })
      .finally(() => { if (fetching === job) fetching = null; });
    fetching = job;
    return job;
  }
  let improving = null;
  const behind = () => Boolean(change?.behind() && modelFile && !fetching);
  function improve() {
    if (!behind()) return Promise.resolve(null);
    improving ||= downloadResuming((signal, progress) => prepareWindowsModel(change.current, change.folder(change.current), signal, progress, prepareModel),
      { signal: new AbortController().signal, stallMs, retryMs, progress: () => {}, wait })
      .then(files => { change.arrived(files); return 'fetched'; }, error => error.reason || 'network')
      .finally(() => { improving = null; });
    return improving;
  }
  function changeModel() {
    if (child || pending.size || fetching) return;
    const files = change?.take(modelFile);
    if (files) modelFile = files;
  }
  function ended(current, cause, message) {
    if (child !== current) return;
    if ([...pending.values()].some(request => request.operation === 'prepare')) failed(cause);
    dispose(message, true);
  }
  async function bytes() {
    async function walk(dir) {
      let total = 0;
      for (const file of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const name = path.join(dir, file.name);
        if (file.isDirectory()) total += await walk(name);
        else if (file.isFile()) total += (await fs.promises.stat(name).catch(() => ({ size: 0 }))).size;
      }
      return total;
    }
    return walk(directory());
  }
  function start() {
    if (child) return;
    const current = launch(binary, detector ? [modelFile] : windows ? modelFile : [path.join(root, 'native-speech.json'), directory()], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    child = current;
    current.stdout.setEncoding('utf8');
    current.stdin.on('error', () => ended(current, 'stopped', 'Speech recognition stopped. Please retry.'));
    current.stderr.on('data', () => {});
    current.on('error', () => ended(current, 'missing', 'Speech recognition could not start. Please retry.'));
    current.on('exit', (code, signal) => ended(current, platform.helperEnded(code, signal), 'Speech recognition stopped. Please retry.'));
    current.stdout.on('data', chunk => {
      if (child !== current) return;
      output += chunk.toString('utf8');
      if (output.length > 400000) { dispose('Speech recognition returned an invalid response.', true); return; }
      let end;
      while ((end = output.indexOf('\n')) >= 0) {
        const line = output.slice(0, end); output = output.slice(end + 1);
        let value; try { value = JSON.parse(line); } catch { continue; }
        const request = pending.get(value.id);
        if (!request) continue;
        if (['model', 'warming'].includes(value.stage)) {
          request.stage = value.stage; request.arm?.();
          void bytes().then(loaded => {
            if (child === current && pending.has(value.id)) reportProgress({ stage: value.stage, loaded, language: request.language });
          });
          continue;
        }
        clearTimeout(request.timer); pending.delete(value.id);
        if (value.cancelled === true) { request.reject(new Error('Cancelled')); continue; }
        if (value.error) {
          if (['network', 'server', 'storage', 'load'].includes(value.cause)) failed(value.cause);
          else if (request.operation === 'prepare') failed('load');
          request.reject(Object.assign(new Error(value.error), { fault: true })); dispose(value.error, true); continue;
        }
        const timed = !windows || (Array.isArray(value.tokens) && Array.isArray(value.timestamps) && value.tokens.length === value.timestamps.length
          && value.tokens.every(token => typeof token === 'string') && value.timestamps.every(Number.isFinite));
        if (request.operation === 'prepare' ? value.ready !== true : typeof value.text !== 'string' || value.text.length > 100000 || !timed || (detector && !/^[a-z]{2,3}$/.test(value.language))) {
          request.reject(Object.assign(new Error('Speech recognition returned an invalid response.'), { fault: true })); dispose(); continue;
        }
        request.resolve(value);
      }
    });
  }
  function request(value = {}) {
    if (!windows) return send(value);
    changeModel();
    const used = version();
    return hear(value).then(answer => { if (value.operation === 'transcribe' && answer.text?.trim()) change.wrote(used); return answer; }, error => {
      const back = error.fault && change.stepBack(used);
      if (!back) throw error;
      if (!back.again) { dispose(); modelFile = back.files; }
      return hear(value);
    });
  }
  function hear(value) {
    if (value.operation !== 'transcribe') return send(value);
    if (!(value.audio instanceof Float32Array) || !value.audio.length) return send(value);
    let inferenceMs = 0;
    const hearing = ++hearings;
    return hearRecording(value.audio, config.longDictation, async stretch => {
      if (cancelledHearing === hearing) throw new Error('Cancelled');
      const answer = await send({ ...value, audio: stretch });
      inferenceMs += answer.inferenceMs || 0;
      return answer.tokens.map((text, index) => ({ text, start: answer.timestamps[index] }));
    }).then(text => ({ text, inferenceMs }));
  }
  function send({ operation, audio, language = 'en', languages = [language] } = {}) {
    if (!available) return Promise.reject(new Error('Native speech recognition is unavailable.'));
    const candidates = detector && Array.isArray(languages) ? languages.filter(code => code !== 'auto') : languages;
    if (!(detector ? ['prepare', 'detect', 'transcribe'] : ['prepare', 'transcribe']).includes(operation) ||
      (detector ? (language !== 'auto' && !/^[a-z]{2,3}$/.test(language)) || !Array.isArray(candidates) || candidates.length > 100 || !candidates.every(code => typeof code === 'string' && /^[a-z]{2,3}$/.test(code))
        : !Array.isArray(languages) || !languages.length || languages.length > config.languages.length ||
      !languages.every(code => config.languages.includes(code)) || (language !== 'auto' && !config.languages.includes(language)))) return Promise.reject(new Error('Unsupported speech language.'));
    if (operation !== 'prepare' && (!(audio instanceof Float32Array) || !audio.length || audio.length > config.sampleRate * config.maxAudioSeconds || !audio.every(Number.isFinite))) return Promise.reject(new Error('Invalid recording.'));
    if (pending.size) {
      if (operation === 'prepare' && preparing) return preparing;
      return Promise.reject(new Error('Speech recognition is busy. Please retry.'));
    }
    const id = ++nextId;
    const promise = new Promise((resolve, reject) => {
      const entry = { resolve, reject, timer: null, language, operation, stage: null, arm: null };
      pending.set(id, entry);
      const arm = () => {
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
          if (operation === 'prepare' || entry.stage) failed(entry.stage === 'warming' || (windows || detector) ? 'load' : 'network');
          dispose('Speech recognition timed out. Please retry.', true);
        }, operation === 'prepare' ? config.prepareTimeoutMs : config.transcriptionTimeoutMs);
      };
      entry.arm = arm;
      const dispatch = () => {
        if (!pending.has(id)) return;
        arm();
        try {
          start();
          const encoded = audio ? Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength).toString('base64') : undefined;
          child.stdin.write(JSON.stringify({ id, operation, language, languages: candidates, audio: encoded }) + '\n');
        } catch { dispose('Speech recognition could not start. Please retry.', true); }
      };
      if ((detector || windows) && !modelFile) {
        reportProgress({ stage: 'model', language: 'auto' });
        fetchModel().then(() => {
          if (!pending.has(id)) return;
          reportProgress({ stage: 'warming', language: 'auto' }); dispatch();
        }, error => {
          if (!pending.has(id)) return;
          dispose(error.reason === 'storage' ? 'The speech model could not be saved. Free up some disk space and retry.' : 'The speech model could not be prepared. Check your connection and retry.', change?.onTrial());
        });
      } else dispatch();
    });
    if (operation === 'prepare') {
      preparing = promise;
      void promise.finally(() => { if (preparing === promise) preparing = null; }).catch(() => {});
    }
    return promise;
  }
  function cancel() {
    cancelledHearing = hearings;
    if (windows || !child) return;
    for (const [id, entry] of pending) {
      if (entry.operation === 'prepare') continue;
      try { child.stdin.write(JSON.stringify({ id, operation: 'cancel', language: 'auto', languages: [] }) + '\n'); } catch { /* the helper's own exit answers it */ }
    }
  }
  function downloaded() {
    if (windows) return change.held(version());
    const size = name => fs.statSync(path.join(directory(), name), { throwIfNoEntry: false })?.size;
    if (detector) return size(model.filename) === model.bytes;
    return ['Preprocessor.mlmodelc', 'Encoder.mlmodelc', 'Decoder.mlmodelc', 'JointDecisionv3.mlmodelc', 'parakeet_vocab.json'].every(name => size(name) !== undefined);
  }
  return { request, dispose, cancel, downloaded, improve, behind, get pid() { return child?.pid; }, available };
}
function createNativeSpeech(options = {}) {
  const primary = createSpeechProcess(options);
  const language = createSpeechProcess({ ...options, kind: 'language' });
  return {
    request(value) {
      if (value?.engine && !['primary', 'language'].includes(value.engine)) return Promise.reject(new Error('Unsupported speech engine.'));
      return (value?.engine === 'language' ? language : primary).request(value);
    },
    dispose() { primary.dispose(); language.dispose(); },
    cancel() { primary.cancel(); language.cancel(); },
    get pid() { return primary.pid; },
    get pids() { return [primary.pid, language.pid].filter(Boolean); },
    capabilities: () => ({ available: language.available, primaryAvailable: primary.available, languages: config.languages, idleMs: config.idleMs, wakeAfterMs: config.wakeAfterMs, primaryWaitMs: config.primaryWait?.maxMs, primaryWaitAfterSeconds: config.primaryWait?.afterSeconds, nonLatinScripts: config.nonLatinScripts }),
    behind: () => primary.behind(), improve: () => primary.improve(),
    downloaded: () => primary.available && primary.downloaded() && (!language.available || language.downloaded()),
  };
}
module.exports = { createNativeSpeech, downloadResuming };
