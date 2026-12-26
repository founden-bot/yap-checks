import { speechConfig } from './speech-config.mjs';
import { speechLanguage } from './speech-language.mjs';
const limits = speechConfig.resources;

export function createSpeechClient(onState, onPreparation = () => {}, getOptions = () => ({}), onMetrics = () => {}) {
  let worker = null, family = null, nextId = 0, idleTimer = null;
  let retirement = null;
  const pending = new Map();
  function release(error = new Error('Cancelled'), state = 'idle') {
    clearTimeout(idleTimer);
    idleTimer = null;
    const previous = worker;
    worker = null; family = null;
    if (previous && !pending.size) {
      retirement = new Promise(resolve => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true; clearTimeout(timer);
          previous.onmessage = previous.onerror = previous.onmessageerror = null;
          previous.terminate(); retirement = null; resolve();
        };
        const timer = setTimeout(finish, 2000);
        previous.onmessage = ({ data }) => { if (data.disposed) finish(); };
        previous.onerror = previous.onmessageerror = finish;
        try { previous.postMessage({ dispose: true }); } catch { finish(); }
      });
    } else if (previous) {
      previous.onmessage = previous.onerror = previous.onmessageerror = null;
      previous.terminate();
    }
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error); }
    pending.clear();
    onState(state);
  }
  function rest() {
    clearTimeout(idleTimer);
    if (!pending.size) idleTimer = setTimeout(() => {
      if (getOptions().keepWarm) rest(); else release();
    }, limits.idleMs);
  }
  function start(key) {
    if (worker && family === key) return;
    const current = new Worker(new URL('./speech-worker.mjs', import.meta.url), { type: 'module' });
    worker = current; family = key;
    current.onmessage = ({ data }) => {
      if (worker !== current) return;
      if (data.preparation) { onPreparation(data.preparation); return; }
      if (data.state) { onState(data.state, data.language, data.backend); return; }
      const request = pending.get(data.id);
      if (!request) return;
      if (data.error) { release(new Error(data.error), 'error'); return; }
      clearTimeout(request.timer);
      pending.delete(data.id);
      if (data.metrics && !request.detectOnly) { try { onMetrics(data.metrics); } catch {} }
      request.resolve(data.result);
      rest();
    };
    current.onerror = current.onmessageerror = () => {
      if (worker === current) release(new Error('Speech recognition stopped. Please retry.'), 'error');
    };
  }
  function request(audio, language = 'auto', languages, detectOnly = false) {
    if (audio && (!(audio instanceof Float32Array) || !audio.length || audio.length > limits.sampleRate * limits.maxAudioSeconds)) {
      return Promise.reject(new Error('Recording exceeds the supported audio limit.'));
    }
    const backend = getOptions().backend === 'wasm' ? 'wasm' : 'auto';
    let effectiveLanguage;
    try { effectiveLanguage = speechLanguage(language, languages); }
    catch (error) { return Promise.reject(error); }
    const modelFamily = effectiveLanguage === 'en' && !family?.startsWith('multilingual:') ? 'english' : 'multilingual';
    const key = modelFamily + ':' + backend;
    if (audio && pending.size && family !== key && family?.slice(0, family.lastIndexOf(':')) === key.slice(0, key.lastIndexOf(':')) &&
        ![...pending.values()].some(item => item.audio)) release();
    if (pending.size) {
      if (family !== key) return Promise.reject(new Error('Speech recognition is busy. Please retry.'));
      const preparation = [...pending.values()].find(item => !item.audio);
      if (!audio) return (preparation || [...pending.values()][0]).promise.then(() => null);
      if ([...pending.values()].some(item => item.audio)) return Promise.reject(new Error('Speech recognition is busy. Please retry.'));
    }
    if (worker && family !== key) release();
    family = key;
    clearTimeout(idleTimer);
    const id = ++nextId;
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    const timer = setTimeout(() => {
      release(new Error('Speech recognition timed out. Please retry.'), 'error');
    }, audio ? limits.transcriptionTimeoutMs : limits.prepareTimeoutMs);
    pending.set(id, { resolve, reject, promise, timer, audio: !!audio, detectOnly });
    const dispatch = () => {
      if (!pending.has(id)) return;
      try {
        start(key);
        worker.postMessage({ id, audio, language, languages, backend, detectOnly }, audio ? [audio.buffer] : []);
      } catch (error) { release(error, 'error'); }
    };
    if (retirement) void retirement.then(dispatch);
    else dispatch();
    return promise;
  }
  return {
    prepare: (language, languages) => request(undefined, language, languages),
    detect: audio => request(audio.slice(0, 30 * limits.sampleRate), 'auto', undefined, true),
    transcribe: (audio, language, languages) => request(audio, language, languages),
    conserve({ force = false } = {}) {
      if (!worker || [...pending.values()].some(item => item.audio)) return false;
      if (force || !pending.size || family.endsWith(':auto')) { release(); return true; }
      return false;
    },
    dispose: () => release(),
  };
}
