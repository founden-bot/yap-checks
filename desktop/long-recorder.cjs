const fs = require('node:fs');
const {
  TRANCHE_MIN_SECONDS,
  TRANCHE_MAX_SECONDS,
  LONG_MAX_SECONDS,
  PAUSE_RMS_THRESHOLD,
  HEADER_BYTES,
  validRate,
  encodePcm16,
  patchWavHeader,
  findPauseCut,
} = require('./long-recording.cjs');

const FSYNC_INTERVAL_MS = 10000;

function createLongRecorder({
  history,
  onProgress = () => {},
  trancheMinSeconds = TRANCHE_MIN_SECONDS,
  trancheMaxSeconds = TRANCHE_MAX_SECONDS,
  maxSeconds = LONG_MAX_SECONDS,
  pauseThreshold = PAUSE_RMS_THRESHOLD,
  now = Date.now,
} = {}) {
  let active = null;

  function openSegmentFd(file) {
    return fs.openSync(file, 'r+');
  }

  function writeSamplesToActive(samples) {
    if (!samples.length) return;
    const pcm = encodePcm16(samples);
    const offset = HEADER_BYTES + active.dataBytes;
    fs.writeSync(active.fd, pcm, 0, pcm.length, offset);
    active.dataBytes += pcm.length;
    active.segSamples += samples.length;
    active.totalSamples += samples.length;
    patchWavHeader(active.fd, active.dataBytes);
  }

  function closeActiveFd(sync = true) {
    if (!active || active.fd === null) return;
    try {
      patchWavHeader(active.fd, active.dataBytes);
      if (sync) fs.fsyncSync(active.fd);
    } finally {
      try { fs.closeSync(active.fd); } catch {}
      active.fd = null;
    }
  }

  function start(rate) {
    if (!history) throw new Error('Local history is unavailable.');
    if (active) throw new Error('A long recording is already in progress.');
    if (!validRate(rate)) throw new Error('Invalid recording sample rate.');
    const created = history.startLongRecording(rate);
    const fd = openSegmentFd(created.file);
    active = {
      id: created.id,
      rate,
      seq: created.seq,
      file: created.file,
      fd,
      dataBytes: 0,
      segSamples: 0,
      totalSamples: 0,
      lastFsyncAt: now(),
      startedAt: now(),
    };
    return { id: active.id, seq: active.seq };
  }

  function append(samples) {
    if (!active) return { ok: false, reason: 'inactive' };
    if (!(samples instanceof Float32Array) || !samples.length) return { ok: false, reason: 'invalid' };
    const maxTotalSamples = Math.round(active.rate * maxSeconds);
    const remainingRoom = maxTotalSamples - active.totalSamples;
    if (remainingRoom <= 0) {
      return { ok: true, id: active.id, seq: active.seq, totalMs: Math.round((active.totalSamples / active.rate) * 1000), limitReached: true };
    }
    let incoming = samples.length > remainingRoom ? samples.subarray(0, remainingRoom) : samples;
    const minSegSamples = Math.round(active.rate * trancheMinSeconds);
    const maxSegSamples = Math.round(active.rate * trancheMaxSeconds);

    while (incoming.length > 0) {
      const projected = active.segSamples + incoming.length;
      const mustCut = projected >= maxSegSamples;
      if (projected > minSegSamples || mustCut) {
        const searchStart = Math.max(0, minSegSamples - active.segSamples);
        const maxTake = Math.min(incoming.length, Math.max(searchStart, maxSegSamples - active.segSamples));
        const searchSlice = incoming.subarray(searchStart, maxTake);
        const pause = searchSlice.length > 0 ? findPauseCut(searchSlice, active.rate, pauseThreshold) : { index: 0, rms: Infinity, isPause: false };
        if (pause.isPause || mustCut) {
          const cutAt = Math.min(incoming.length, searchStart + (pause.index > 0 ? pause.index : searchSlice.length));
          const head = incoming.subarray(0, cutAt);
          const tail = incoming.subarray(cutAt);
          if (head.length) writeSamplesToActive(head);
          const segMs = Math.round((active.segSamples / active.rate) * 1000);
          const totalMs = Math.round((active.totalSamples / active.rate) * 1000);
          closeActiveFd(true);
          history.updateLongProgress(active.id, active.seq, segMs, totalMs);
          if (active.totalSamples >= maxTotalSamples) break;
          const next = history.rollLongSegment(active.id, active.seq, active.seq + 1, active.rate);
          active.seq = next.seq;
          active.file = next.file;
          active.fd = openSegmentFd(next.file);
          active.dataBytes = 0;
          active.segSamples = 0;
          active.lastFsyncAt = now();
          incoming = tail;
          continue;
        }
      }
      writeSamplesToActive(incoming);
      incoming = incoming.subarray(incoming.length);
    }

    const currentTime = now();
    if (active.fd !== null && currentTime - active.lastFsyncAt >= FSYNC_INTERVAL_MS) {
      fs.fsyncSync(active.fd);
      active.lastFsyncAt = currentTime;
    }
    const segMs = Math.round((active.segSamples / active.rate) * 1000);
    const totalMs = Math.round((active.totalSamples / active.rate) * 1000);
    history.updateLongProgress(active.id, active.seq, segMs, totalMs);
    onProgress({ id: active.id, seq: active.seq, totalMs });
    return {
      ok: true,
      id: active.id,
      seq: active.seq,
      totalMs,
      limitReached: active.totalSamples >= maxTotalSamples,
    };
  }

  function finish() {
    if (!active) return null;
    const session = active;
    active = null;
    try {
      if (session.fd !== null) {
        patchWavHeader(session.fd, session.dataBytes);
        fs.fsyncSync(session.fd);
        fs.closeSync(session.fd);
        session.fd = null;
      }
    } catch {
      try { if (session.fd !== null) fs.closeSync(session.fd); } catch {}
    }
    const segMs = Math.round((session.segSamples / session.rate) * 1000);
    const totalMs = Math.round((session.totalSamples / session.rate) * 1000);
    history.updateLongProgress(session.id, session.seq, segMs, totalMs);
    return history.finishLongRecording(session.id, totalMs);
  }

  return {
    start,
    append,
    finish,
    active: () => (active ? { id: active.id, seq: active.seq, rate: active.rate, totalMs: Math.round((active.totalSamples / active.rate) * 1000) } : null),
  };
}

module.exports = { createLongRecorder };
