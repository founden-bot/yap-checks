import { speechConfig } from './speech-config.mjs';
import { speechLanguage, detectSpeechLanguage } from './speech-language.mjs';
let modelPromise = null;
let queue = Promise.resolve();
let actualBackend = null;
let modelFamily = null;
let LogitsProcessorList;
const onWebKit = /AppleWebKit/.test(navigator.userAgent) && !/Chrom(e|ium)\//.test(navigator.userAgent);
const onMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const inBrowser = self.location.protocol !== 'file:';
async function load(language, languages, preferredBackend, light) {
  const effectiveLanguage = speechLanguage(language, languages);
  const key = effectiveLanguage === 'en' ? 'english' : 'multilingual';
  if (!modelPromise) modelPromise = (async () => {
    postMessage({ state: 'loading', language });
    const reportPreparation = value => postMessage({ preparation: { ...value, language } });
    reportPreparation({ stage: 'library' });
    const library = await import(speechConfig.library);
    const { pipeline, env } = library;
    LogitsProcessorList = library.LogitsProcessorList;
    env.allowLocalModels = false;
    env.useWasmCache = false;
    const size = light ? speechConfig.light : speechConfig;
    const config = key === 'english' ? size : size.multilingual;
    env.remotePathTemplate = `{model}/resolve/${config.revision}/`;
    const warmup = { max_new_tokens: 1, ...(key === 'multilingual' ? { language: effectiveLanguage === 'auto' ? 'en' : effectiveLanguage, task: 'transcribe' } : {}) };
    const files = new Map();
    let lastProgress = 0, total = 0;
    const progress_callback = (event) => {
      if (event.status !== 'progress' || !event.file?.endsWith('.onnx')) return;
      if (Number.isFinite(event.loaded)) files.set(event.file, event.loaded);
      const now = Date.now();
      if (now - lastProgress < 150 && event.progress !== 100) return;
      lastProgress = now;
      const loaded = [...files.values()].reduce((a, b) => a + b, 0);
      reportPreparation({ stage: 'model', loaded, ...(total ? { total: Math.max(total, loaded) } : {}) });
    };
    const prepareModel = async (options) => {
      reportPreparation({ stage: 'model', loaded: 0 });
      files.clear();
      total = speechConfig.bytes[light ? 'light' : 'base'][options.device] ?? 0;
      const loaded = await pipeline('automatic-speech-recognition', config.model, { ...options, revision: config.revision, progress_callback });
      reportPreparation({ stage: 'warming' });
      try { await loaded(new Float32Array(16000), warmup); }
      catch (error) { await loaded.dispose().catch(() => {}); throw error; }
      return loaded;
    };
    let model, backend = 'wasm';
    const adapter = preferredBackend === 'wasm' || (inBrowser && (onWebKit || onMobile)) ? null : await navigator.gpu?.requestAdapter().catch(() => null);
    const useGpu = !!adapter?.features.has('shader-f16');
    env.backends.onnx.wasm.numThreads = !self.crossOriginIsolated ? 1 : !inBrowser ? speechConfig.resources.maxCpuThreads
      : useGpu ? 1 : Math.max(1, Math.min(speechConfig.resources.maxWebThreads, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
    if (inBrowser && !useGpu) env.backends.onnx.wasm.wasmPaths = Object.fromEntries(Object.entries(speechConfig.processorRuntime).map(([part, file]) => [part, new URL(file, import.meta.url).href]));
    if (useGpu) {
      try {
        model = await prepareModel(speechConfig.gpu);
        backend = 'webgpu';
      } catch (error) {
        await model?.dispose().catch(() => {});
        model = null;
        console.warn('GPU speech unavailable, using CPU', error.name);
      }
    }
    if (!model) {
      model = await prepareModel(speechConfig.cpu);
    }
    actualBackend = backend;
    modelFamily = key;
    postMessage({ state: 'ready', backend, language });
    return model;
  })();
  return modelPromise;
}
let outstanding = 0;
self.onmessage = ({ data }) => {
  if (data.dispose) {
    queue = queue.catch(() => {}).then(async () => {
      try { const model = await modelPromise; await model?.dispose(); }
      finally { modelPromise = null; postMessage({ disposed: true }); self.close(); }
    });
    return;
  }
  if (outstanding >= 2 || (data.audio && (!(data.audio instanceof Float32Array) || !data.audio.length || data.audio.length > speechConfig.resources.sampleRate * speechConfig.resources.maxAudioSeconds))) {
    postMessage({ id: data.id, error: 'Speech request exceeds resource limits.' });
    return;
  }
  outstanding++;
  queue = queue.catch(() => {}).then(async () => {
    try {
      const language = data.language || 'auto';
      const languages = data.languages;
      const effectiveLanguage = speechLanguage(language, languages);
      const started = performance.now();
      const model = await load(language, languages, data.backend, data.light);
      const prepared = performance.now();
      let result = null;
      if (data.audio) {
        const detected = effectiveLanguage === 'auto' ? await detectSpeechLanguage(model, data.audio, languages, LogitsProcessorList) : effectiveLanguage;
        const options = { chunk_length_s: 30, stride_length_s: 5, ...(data.times ? { return_timestamps: true } : {}), ...(modelFamily === 'multilingual' ? { language: detected, task: 'transcribe' } : {}) };
        result = data.detectOnly
          ? { language: detected, detectionMs: Math.round(performance.now() - prepared), prepareMs: Math.round(prepared - started) }
          : { ...await model(data.audio, options), language: detected };
      }
      postMessage({ id: data.id, result, metrics: { backend: actualBackend, prepareMs: Math.round(prepared-started), inferenceMs: Math.round(performance.now()-prepared), audioMs: Math.round((data.audio?.length || 0)/speechConfig.resources.sampleRate*1000) } });
    } catch (error) { postMessage({ id: data.id, error: error.message }); }
    finally { outstanding--; }
  });
};
