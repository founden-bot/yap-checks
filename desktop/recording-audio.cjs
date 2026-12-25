const HEADER_BYTES = 44;
const MIN_RATE = 8000, MAX_RATE = 48000;

function validRate(rate) { return Number.isInteger(rate) && rate >= MIN_RATE && rate <= MAX_RATE; }

function encode(samples, rate) {
  if (!(samples instanceof Float32Array) || !samples.length || !validRate(rate)) throw new Error('Invalid recording');
  const wav = Buffer.alloc(HEADER_BYTES + samples.length * 2);
  wav.write('RIFF', 0, 'ascii'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii'); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii'); wav.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const value = Number.isFinite(samples[i]) ? Math.max(-1, Math.min(1, samples[i])) : 0;
    wav.writeInt16LE(Math.round(value < 0 ? value * 0x8000 : value * 0x7fff), HEADER_BYTES + i * 2);
  }
  return wav;
}

function decode(wav) {
  if (!Buffer.isBuffer(wav) || wav.length <= HEADER_BYTES || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE' ||
      wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16 || wav.toString('ascii', 36, 40) !== 'data') throw new Error('Unreadable recording');
  const rate = wav.readUInt32LE(24), count = Math.min(wav.readUInt32LE(40), wav.length - HEADER_BYTES) >> 1;
  if (!validRate(rate) || !count) throw new Error('Unreadable recording');
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) { const value = wav.readInt16LE(HEADER_BYTES + i * 2); samples[i] = value < 0 ? value / 0x8000 : value / 0x7fff; }
  return { samples, rate };
}

module.exports = { encode, decode, validRate };
