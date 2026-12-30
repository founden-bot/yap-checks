import { createSpeechClient as createFallback } from './speech-client.mjs';
import { writtenLanguage } from './written-language.mjs';

export function createSpeechClient(report, onPreparation = () => {}, getOptions = () => ({}), onMetrics = () => {}) {
  const bridge = globalThis.verba;
  let told = 'idle';
  const onState = (value, ...rest) => { told = value; return report(value, ...rest); };
  const fallback = createFallback(onState, onPreparation, getOptions, onMetrics);
  const capabilities = bridge?.nativeSpeechCapabilities?.() ?? Promise.resolve({ available: false });
  let running = null, ticket = null;
  let epoch = 0, preparing = null, warming = null, transcribing = false, idle = null, nativeActive = false, nativeReady = false, languageReady = false, primaryFailed = false, primaryShown = false, prepareMs = 0, primaryPrepareMs = 0;
  let lastUse = 0, touching = null, wakeMs = 0, unusedMs = 0, awake = null, checkingRoom = null;
  const WAKE_CHECK_MS = 2000;
  const SILENCE = new Float32Array(16000);
  const primaryOnlyEngine = info => !info.available && info.primaryAvailable;
  const chosen = () => { const value = getOptions().languages; return Array.isArray(value) ? value : []; };
  const fixedPrimary = (info, languages) => info.available && info.primaryAvailable && !primaryFailed && languages.length === 1 && info.languages.includes(languages[0]);
  const script = (info, code) => Object.keys(info.nonLatinScripts || {}).find(name => info.nonLatinScripts[name].includes(code)) || 'latin';
  const sharedScript = (info, languages) => info.available && info.primaryAvailable && !primaryFailed && !!info.nonLatinScripts && languages.length > 1 &&
    !languages.includes('fr') && languages.every(code => info.languages.includes(code)) && new Set(languages.map(code => script(info, code))).size === 1;
  const latinGuess = (info, languages) => {
    if (!info.nonLatinScripts) return null;
    const candidates = (languages.length ? languages : info.languages).filter(code => info.languages.includes(code) && code !== 'fr' && script(info, code) === 'latin');
    return candidates.includes('en') ? 'en' : candidates[0] || null;
  };
  bridge?.onNativeSpeechProgress?.(value => {
    if (nativeActive && !languageReady && value.engine === 'language') onPreparation({ ...value, language: 'auto' });
    if (nativeActive && !nativeReady && value.engine === 'primary' && primaryShown) onPreparation({ ...value, language: 'auto' });
  });
  function rest(info) {
    clearTimeout(idle);
    idle = setTimeout(() => {
      if (getOptions().keepWarm) rest(info); else release();
    }, info.idleMs);
  }
  function release() {
    epoch++; clearTimeout(idle); clearTimeout(awake); preparing = warming = touching = checkingRoom = null; nativeActive = nativeReady = languageReady = primaryFailed = primaryShown = false; prepareMs = primaryPrepareMs = wakeMs = unusedMs = 0;
    void bridge?.nativeSpeechDispose?.(); fallback.dispose();
  }
  async function room() {
    if (getOptions().blocked !== true) return true;
    try { const policy = await bridge?.healthPolicy?.(); return !!policy && policy.blocked !== true; } catch { return false; }
  }
  function warm(info, version, asked = false) {
    if (!info.primaryAvailable || warming || nativeReady || primaryFailed || checkingRoom) return;
    if (!asked && getOptions().blocked === true) {
      const check = room().then(free => { if (checkingRoom === check) checkingRoom = null; if (free && epoch === version) warm(info, version, true); },
        () => { if (checkingRoom === check) checkingRoom = null; });
      checkingRoom = check;
      return;
    }
    const start = performance.now();
    const promise = bridge.nativeSpeech({ engine: 'primary', operation: 'prepare', language: 'auto', languages: info.languages }).then(value => {
      if (epoch !== version) return;
      if (value.error) throw new Error(value.error);
      nativeReady = true; primaryPrepareMs = performance.now() - start; lastUse = performance.now();
    }).catch(() => {
      if (epoch === version) primaryFailed = true;
    }).finally(() => { if (warming === promise) warming = null; });
    warming = promise;
  }
  async function preparePrimary(info, version, backend, language, languages) {
    if (warming) await warming;
    if (epoch !== version) throw new Error('Cancelled');
    if (nativeReady) return true;
    if (primaryFailed) return false;
    nativeActive = true; primaryShown = true;
    onState('loading', 'auto', backend); onPreparation({ stage: 'library', language: 'auto' });
    const start = performance.now();
    try {
      const prepared = await bridge.nativeSpeech({ engine: 'primary', operation: 'prepare', language, languages });
      if (prepared.error) throw new Error(prepared.error);
    } catch (error) {
      if (epoch !== version || primaryOnlyEngine(info)) throw error;
      primaryFailed = true; primaryShown = false;
      return false;
    }
    if (epoch !== version) throw new Error('Cancelled');
    prepareMs = performance.now() - start; primaryPrepareMs = 0; nativeReady = true; primaryShown = false; lastUse = performance.now();
    onState('ready', 'auto', backend);
    if (!transcribing) rest(info);
    return true;
  }
  function touch(info, version, atPress = false) {
    const unused = lastUse ? performance.now() - lastUse : 0;
    if (atPress) { unusedMs = unused; wakeMs = 0; }
    if (touching || transcribing || getOptions().blocked === true || !Number.isFinite(info.wakeAfterMs) || unused < info.wakeAfterMs) return;
    const passes = [];
    if (languageReady && !fixedPrimary(info, chosen()) && !(nativeReady && sharedScript(info, chosen()))) passes.push(bridge.nativeSpeech({ engine: 'language', operation: 'detect', audio: SILENCE, language: 'auto' }));
    if (nativeReady) passes.push(bridge.nativeSpeech({ engine: 'primary', operation: 'transcribe', audio: SILENCE, language: 'auto', languages: info.languages }));
    if (!passes.length) return;
    const start = performance.now();
    const promise = Promise.allSettled(passes).then(() => {
      if (epoch === version) { if (atPress) wakeMs = performance.now() - start; lastUse = performance.now(); }
    }).finally(() => { if (touching === promise) touching = null; });
    touching = promise;
  }
  function stayAwake(info) {
    clearTimeout(awake);
    awake = setTimeout(() => {
      if (transcribing || !getOptions().keepWarm) return;
      const version = epoch;
      touch(info, version);
      if (detecting(info)) {
        if (!languageReady && !preparing) void room().then(free => { if (free && epoch === version && !transcribing && getOptions().keepWarm) void prepare().catch(() => {}); });
        else warm(info, version);
      }
      stayAwake(info);
    }, WAKE_CHECK_MS);
  }
  const detecting = info => info.available && info.primaryAvailable && !fixedPrimary(info, chosen());
  function woke() {
    const value = { unusedMs: Math.round(unusedMs), wakeMs: Math.round(wakeMs) };
    unusedMs = wakeMs = 0;
    return value;
  }
  async function prepare() {
    if (preparing) return preparing;
    const version = epoch;
    const promise = (async () => {
      const info = await capabilities;
      if (epoch !== version) throw new Error('Cancelled');
      const languages = chosen();
      if (primaryOnlyEngine(info)) {
        await preparePrimary(info, version, 'cpu', 'auto', info.languages);
        return;
      }
      if (!info.available) return await fallback.prepare('auto', languages.length ? languages : undefined);
      if (fixedPrimary(info, languages) && await preparePrimary(info, version, 'coreml', languages[0], languages)) return;
      if (languageReady) { warm(info, version); return; }
      nativeActive = true;
      onState('loading', 'auto', 'metal'); onPreparation({ stage: 'library', language: 'auto' });
      warm(info, version);
      const start = performance.now();
      const prepared = await bridge.nativeSpeech({ engine: 'language', operation: 'prepare', language: 'auto' });
      if (prepared.error) throw new Error(prepared.error);
      if (epoch !== version) throw new Error('Cancelled');
      prepareMs = performance.now() - start;
      languageReady = true; lastUse = performance.now();
      warm(info, version);
      onState('ready', 'auto', 'metal');
      if (!transcribing) rest(info);
    })().catch(error => { if (epoch === version) onState('error', 'auto'); throw error; });
    preparing = promise;
    try { await promise; } finally { if (preparing === promise) preparing = null; }
  }
  return {
    prepare,
    async wake() {
      const version = epoch;
      const info = await capabilities;
      stayAwake(info);
      await prepare();
      if (epoch !== version) return;
      touch(info, version, true);
    },
    async transcribe(audio) {
      while (running) { try { await running; } catch { /* the earlier dictation's own outcome */ } }
      const own = { abandoned: false }; ticket = own;
      const work = recognize(audio, own);
      running = work;
      try { return await work; } finally { if (running === work) running = null; if (ticket === own) ticket = null; }
    },
    abandon() { if (ticket) { ticket.abandoned = true; void bridge?.nativeSpeechCancel?.(); } },
    conserve(options = {}) {
      if (transcribing) return false;
      if (nativeActive) { release(); onState('idle', 'auto'); return true; }
      return fallback.conserve(options);
    },
    dispose() {
      release();
      if (['loading', 'ready'].includes(told)) onState('idle', 'auto');
    },
  };
  async function recognize(audio, own) {
      const version = epoch; transcribing = true; clearTimeout(idle);
      const stop = () => { if (epoch !== version || own.abandoned) throw new Error('Cancelled'); };
      let guess = null;
      try {
        await prepare();
        clearTimeout(idle);
        stop();
        if (touching) await touching;
        stop();
        const info = await capabilities;
        stop();
        const languages = chosen();
        if (primaryOnlyEngine(info)) {
          const only = languages.length === 1 ? languages[0] : 'auto';
          const value = await bridge.nativeSpeech({ engine: 'primary', operation: 'transcribe', audio, language: only, languages: languages.length ? languages : info.languages });
          stop();
          if (value.error) throw new Error(value.error);
          try { onMetrics({ backend: 'cpu', routeReason: only === 'auto' ? 'primary-only' : 'fixed-language', prepareMs, primaryPrepareMs: 0, detectionMs: 0, recognitionMs: value.inferenceMs, inferenceMs: value.inferenceMs, audioMs: audio.length / 16, ...woke() }); } catch {}
          prepareMs = 0;
          onState('ready', 'auto', 'cpu'); rest(info);
          return { text: value.text, language: writtenLanguage(value.text, languages) };
        }
        if (!info.available) return await fallback.transcribe(audio, 'auto', languages.length ? languages : undefined);
        nativeActive = true;
        if (fixedPrimary(info, languages) && nativeReady) {
          const value = await bridge.nativeSpeech({ engine: 'primary', operation: 'transcribe', audio, language: languages[0], languages });
          stop();
          if (value.error) throw new Error(value.error);
          try { onMetrics({ backend: 'coreml', routeReason: 'fixed-language', prepareMs, primaryPrepareMs: 0, detectionMs: 0, recognitionMs: value.inferenceMs, inferenceMs: value.inferenceMs, audioMs: audio.length / 16, ...woke() }); } catch {}
          prepareMs = 0;
          onState('ready', 'auto', 'coreml'); rest(info);
          return { text: value.text, language: languages[0] };
        }
        if (sharedScript(info, languages) && nativeReady) {
          const value = await bridge.nativeSpeech({ engine: 'primary', operation: 'transcribe', audio, language: 'auto', languages });
          stop();
          if (value.error) throw new Error(value.error);
          try { onMetrics({ backend: 'coreml', routeReason: 'shared-script', prepareMs, primaryPrepareMs, detectionMs: 0, recognitionMs: value.inferenceMs, inferenceMs: value.inferenceMs, audioMs: audio.length / 16, ...woke() }); } catch {}
          prepareMs = 0; primaryPrepareMs = 0;
          onState('ready', 'auto', 'coreml'); rest(info);
          return { text: value.text, language: writtenLanguage(value.text, languages) };
        }
        const hint = languages.length !== 1 && info.primaryAvailable && nativeReady && !primaryFailed ? latinGuess(info, languages) : null;
        if (hint) guess = bridge.nativeSpeech({ engine: 'primary', operation: 'transcribe', audio, language: hint, languages: [hint] }).catch(error => ({ error: error.message }));
        const detection = languages.length === 1 ? { language: languages[0], inferenceMs: 0 }
          : await bridge.nativeSpeech({ engine: 'language', operation: 'detect', audio: audio.slice(0, 30 * 16000), language: 'auto', ...(languages.length ? { languages } : {}) });
        if (detection.error) throw new Error(detection.error);
        stop();
        const language = detection.language;
        const supported = info.languages.includes(language);
        if (info.primaryAvailable && supported && !nativeReady && !primaryFailed && audio.length >= (info.primaryWaitAfterSeconds ?? 12) * 16000) {
          const until = performance.now() + (info.primaryWaitMs ?? 45000);
          warm(info, version);
          while (!nativeReady && !primaryFailed && performance.now() < until) {
            await Promise.race([warming || checkingRoom || new Promise(resolve => setTimeout(resolve, 500)), new Promise(resolve => setTimeout(resolve, Math.max(0, until - performance.now())))]);
            stop();
            if (!nativeReady && !warming && !checkingRoom) { warm(info, version); if (!warming && !checkingRoom) await new Promise(resolve => setTimeout(resolve, 500)); }
          }
        }
        const usePrimary = info.primaryAvailable && supported && nativeReady;
        const routeReason = usePrimary ? 'primary-ready' : !info.primaryAvailable ? 'primary-unavailable' : !supported ? 'unsupported-language' : primaryFailed ? 'primary-failed' : 'primary-loading';
        const early = guess && usePrimary && language !== 'fr' && script(info, language) === 'latin';
        if (guess && !early && usePrimary) await guess;
        stop();
        const value = early ? await guess : await bridge.nativeSpeech({ engine: usePrimary ? 'primary' : 'language', operation: 'transcribe', audio, language, languages: [language] });
        stop();
        if (value.error) throw new Error(value.error);
        const backend = usePrimary ? 'coreml' : 'metal';
        try { onMetrics({ backend, routeReason, prepareMs, primaryPrepareMs: usePrimary ? primaryPrepareMs : 0, detectionMs: detection.inferenceMs, recognitionMs: value.inferenceMs, inferenceMs: detection.inferenceMs + value.inferenceMs, audioMs: audio.length / 16, early: !!early, ...woke() }); } catch {}
        prepareMs = 0;
        if (usePrimary) primaryPrepareMs = 0;
        onState('ready', 'auto', backend); rest(info);
        return { text: value.text, language };
      } catch (error) {
        if (epoch === version && !own.abandoned) { release(); onState('error', 'auto'); }
        throw error;
      } finally {
        if (guess) await guess;
        transcribing = false; lastUse = performance.now();
      }
  }
}
