class PCMRecorder extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.limit = processorOptions.maxSamples;
    this.counting = processorOptions.counting !== false;
    this.total = 0; this.used = 0; this.stopped = false;
    this.buffer = new Float32Array(1024);
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') this.finish(false);
      else if (data === 'arm') { this.counting = true; this.total = 0; }
      else if (Number.isSafeInteger(data?.maxSamples)) this.limit = Math.max(this.limit, data.maxSamples);
    };
  }
  flush() {
    if (!this.used) return;
    const samples = this.buffer.slice(0, this.used);
    this.used = 0;
    this.port.postMessage({ samples }, [samples.buffer]);
  }
  finish(limit) {
    if (this.stopped) return;
    this.stopped = true; this.flush();
    this.port.postMessage({ stopped: true, limit, samplesRecorded: this.total });
  }
  process(inputs) {
    if (this.stopped) return false;
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    let offset = 0;
    while (offset < samples.length && (!this.counting || this.total < this.limit)) {
      const room = this.counting ? this.limit - this.total : Infinity;
      const count = Math.min(samples.length - offset, this.buffer.length - this.used, room);
      this.buffer.set(samples.subarray(offset, offset + count), this.used);
      this.used += count; offset += count;
      if (this.counting) this.total += count;
      if (this.used === this.buffer.length) this.flush();
    }
    if (this.counting && this.total === this.limit) this.finish(true);
    return !this.stopped;
  }
}
registerProcessor('pcm-recorder', PCMRecorder);
