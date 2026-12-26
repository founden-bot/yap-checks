const fs = require('node:fs');

const TRANCHE_MIN_SECONDS = 225;
const TRANCHE_TARGET_SECONDS = 240;
const TRANCHE_MAX_SECONDS = 245;
const LONG_MAX_SECONDS = 14400; // 4 hours safety ceiling
const LONG_MAX_MS = LONG_MAX_SECONDS * 1000;
const FLUSH_SECONDS = 2;
const PAUSE_WINDOW_SECONDS = 0.1;
const PAUSE_RMS_THRESHOLD = 0.012;
const HEADER_BYTES = 44;
const MIN_RATE = 8000;
const MAX_RATE = 48000;

function validRate(rate) {
  return Number.isInteger(rate) && rate >= MIN_RATE && rate <= MAX_RATE;
}

function encodePcm16(samples) {
  if (!(samples instanceof Float32Array) || !samples.length) throw new Error('Invalid PCM samples');
  const buf = Buffer.allocUnsafe(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const value = Number.isFinite(samples[i]) ? Math.max(-1, Math.min(1, samples[i])) : 0;
    buf.writeInt16LE(Math.round(value < 0 ? value * 0x8000 : value * 0x7fff), i * 2);
  }
  return buf;
}

function wavHeader(dataBytes, rate) {
  if (!validRate(rate) || !Number.isSafeInteger(dataBytes) || dataBytes < 0 || dataBytes > 0x7fffffd0) {
    throw new Error('Invalid WAV header parameters');
  }
  const header = Buffer.alloc(HEADER_BYTES);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(dataBytes + 36, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  return header;
}

function patchWavHeader(fd, dataBytes) {
  const riffSize = Buffer.allocUnsafe(4);
  riffSize.writeUInt32LE(dataBytes + 36, 0);
  const dataSize = Buffer.allocUnsafe(4);
  dataSize.writeUInt32LE(dataBytes, 0);
  fs.writeSync(fd, riffSize, 0, 4, 4);
  fs.writeSync(fd, dataSize, 0, 4, 40);
}

function repairWavFile(filepath) {
  if (!fs.existsSync(filepath)) return { valid: false, samples: 0, rate: 0, durationMs: 0 };
  const stat = fs.statSync(filepath);
  if (stat.size <= HEADER_BYTES) return { valid: false, samples: 0, rate: 0, durationMs: 0 };
  const fd = fs.openSync(filepath, 'r+');
  try {
    const header = Buffer.alloc(HEADER_BYTES);
    if (fs.readSync(fd, header, 0, HEADER_BYTES, 0) !== HEADER_BYTES) {
      return { valid: false, samples: 0, rate: 0, durationMs: 0 };
    }
    if (
      header.toString('ascii', 0, 4) !== 'RIFF' ||
      header.toString('ascii', 8, 12) !== 'WAVE' ||
      header.readUInt16LE(20) !== 1 ||
      header.readUInt16LE(22) !== 1 ||
      header.readUInt16LE(34) !== 16 ||
      header.toString('ascii', 36, 40) !== 'data'
    ) {
      return { valid: false, samples: 0, rate: 0, durationMs: 0 };
    }
    const rate = header.readUInt32LE(24);
    if (!validRate(rate)) return { valid: false, samples: 0, rate: 0, durationMs: 0 };
    const rawDataBytes = stat.size - HEADER_BYTES;
    const dataBytes = rawDataBytes & ~1;
    if (dataBytes <= 0) return { valid: false, samples: 0, rate, durationMs: 0 };
    if (dataBytes !== rawDataBytes) fs.ftruncateSync(fd, HEADER_BYTES + dataBytes);
    const recordedRiff = header.readUInt32LE(4);
    const recordedData = header.readUInt32LE(40);
    if (recordedRiff !== dataBytes + 36 || recordedData !== dataBytes) {
      patchWavHeader(fd, dataBytes);
      fs.fsyncSync(fd);
    }
    const samples = dataBytes >> 1;
    return { valid: true, rate, samples, durationMs: Math.round((samples / rate) * 1000) };
  } finally {
    fs.closeSync(fd);
  }
}

function findPauseCut(samples, rate, threshold = PAUSE_RMS_THRESHOLD) {
  if (!samples || !samples.length) return { index: 0, rms: 0, isPause: true };
  const span = Math.max(1, Math.round(rate * PAUSE_WINDOW_SECONDS));
  const hop = Math.max(1, Math.round(rate / 100));
  if (samples.length <= span) {
    let energy = 0;
    for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
    const rms = Math.sqrt(energy / samples.length);
    return { index: Math.floor(samples.length / 2), rms, isPause: rms < threshold };
  }
  let bestPos = 0;
  let bestEnergy = Infinity;
  for (let pos = 0; pos <= samples.length - span; pos += hop) {
    let energy = 0;
    for (let i = pos; i < pos + span; i++) energy += samples[i] * samples[i];
    if (energy < bestEnergy) {
      bestEnergy = energy;
      bestPos = pos;
    }
  }
  const rms = Math.sqrt(bestEnergy / span);
  return { index: bestPos + Math.floor(span / 2), rms, isPause: rms < threshold };
}

function joinSegmentTexts(parts) {
  return (parts || [])
    .map(part => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join('\n\n');
}

function formatLongDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return hours + ':' + String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
  }
  return minutes + ':' + String(seconds).padStart(2, '0');
}

module.exports = {
  TRANCHE_MIN_SECONDS,
  TRANCHE_TARGET_SECONDS,
  TRANCHE_MAX_SECONDS,
  LONG_MAX_SECONDS,
  LONG_MAX_MS,
  FLUSH_SECONDS,
  PAUSE_WINDOW_SECONDS,
  PAUSE_RMS_THRESHOLD,
  HEADER_BYTES,
  validRate,
  encodePcm16,
  wavHeader,
  patchWavHeader,
  repairWavFile,
  findPauseCut,
  joinSegmentTexts,
  formatLongDuration,
};
