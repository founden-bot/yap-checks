export async function createPCMRecorder(context, source, { maxSamples, onChunk, onLimit, onError = () => {}, counting = true }) {
  if (!Number.isSafeInteger(maxSamples) || maxSamples < 1) throw new Error('Invalid recording bound');
  await context.audioWorklet.addModule(new URL('./pcm-worklet.mjs', import.meta.url));
  const node = new AudioWorkletNode(context, 'pcm-recorder', {
    channelCount: 1, channelCountMode: 'explicit', numberOfInputs: 1, numberOfOutputs: 1,
    processorOptions: { maxSamples, counting },
  });
  let stopped = false, disposed = false, failure = null, pending = null, timer;
  node.port.onmessage = ({ data }) => {
    if (disposed) return;
    if (data.samples) onChunk(data.samples);
    if (data.stopped) {
      stopped = true; clearTimeout(timer); pending?.resolve();
      if (data.limit) onLimit();
    }
  };
  node.onprocessorerror = () => {
    failure = new Error('Audio capture interrupted'); clearTimeout(timer);
    pending?.reject(failure); onError(failure);
  };
  source.connect(node); node.connect(context.destination); // Processor outputs silence.
  return {
    arm() { if (!disposed && !stopped) node.port.postMessage('arm'); },
    extend(seconds) { if (!disposed && !stopped) node.port.postMessage({ maxSamples: Math.round(context.sampleRate * seconds) }); },
    finish() {
      if (failure) return Promise.reject(failure);
      if (disposed) return Promise.reject(new Error('Audio capture was cancelled'));
      if (stopped) return Promise.resolve();
      if (pending) return pending.promise;
      let resolve, reject;
      const promise = new Promise((a, b) => { resolve = a; reject = b; });
      pending = { promise, resolve, reject };
      timer = setTimeout(() => { failure = new Error('Audio capture did not finish'); reject(failure); }, 2000);
      node.port.postMessage('stop');
      return promise;
    },
    dispose() {
      if (disposed) return;
      disposed = true; clearTimeout(timer);
      pending?.reject(new Error('Audio capture was cancelled'));
      node.port.onmessage = null; node.onprocessorerror = null;
      source.disconnect(); node.disconnect(); node.port.close();
    },
  };
}
