export const speechConfig = {
  library: './vendor/transformers/transformers.min.js',
  model: 'onnx-community/whisper-base.en',
  revision: '51eefc0af78b103839eda9e7e4f4186acc6517fe',
  multilingual: { model: 'onnx-community/whisper-base', revision: '1846881b6b3a3024392c1eea3ad983695bc23925' },
  light: {
    model: 'onnx-community/whisper-tiny.en', revision: '794207fec2761281fe63a23a94b7e9f53a4efbc1',
    multilingual: { model: 'onnx-community/whisper-tiny', revision: 'ff4177021cc41f7db950912b73ea4fdf7d01d8e7' },
  },
  processorRuntime: { mjs: './vendor/ort/ort-wasm-simd-threaded.mjs', wasm: './vendor/ort/ort-wasm-simd-threaded.wasm' },
  gpu: { device: 'webgpu', dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' } },
  cpu: { device: 'wasm', dtype: 'q8' },
  bytes: { base: { webgpu: 164_900_000, wasm: 76_900_000 }, light: { wasm: 40_800_000 } },
  resources: {
    idleMs: 60_000,
    prepareTimeoutMs: 300_000,
    stalledDownloadMs: 120_000,
    transcriptionTimeoutMs: 180_000,
    maxAudioSeconds: 300,
    sampleRate: 16_000,
    maxCpuThreads: 2,
    maxWebThreads: 4,
  },
};
