const fs = require('node:fs');

const RETRY_MS = [60000, 5 * 60000, 15 * 60000, 30 * 60000, 60 * 60000];
const GAP_MS = 20000;

function shouldPrepare({ ready, allowed, appStore, speech, recording, overlayReady, dictations, failures = 0, failedAt = 0, startedAt = 0, now = Date.now() }) {
  if (ready) return false;                         // ready once on this install: from now on it loads on demand
  if (appStore) return false;                      // App Review 4.2.3: the App Store edition states the size and asks first (its Prepare button)
  if (dictations > 0) return false;                // someone who has dictated already has the model
  if (!allowed) return false;                      // no download for an install that cannot dictate yet
  if (!['idle', 'error'].includes(speech) || recording !== 'idle' || overlayReady !== true) return false;
  if (now - startedAt < GAP_MS) return false;
  return !failures || now - failedAt >= RETRY_MS[Math.min(failures, RETRY_MS.length) - 1];
}

function createSpeechSetup(file, { now = Date.now } = {}) {
  let ready = false;
  try { ready = !!JSON.parse(fs.readFileSync(file, 'utf8')).readyAt; } catch { ready = false; }
  let failures = 0, failedAt = 0, startedAt = 0;
  return {
    claim(state) {
      const time = now();
      if (!shouldPrepare({ ...state, ready: ready || state.ready === true, failures, failedAt, startedAt, now: time })) return false;
      startedAt = time;
      return true;
    },
    ready() {
      failures = 0;
      if (ready) return;
      ready = true;
      try { fs.writeFileSync(file, JSON.stringify({ readyAt: new Date(now()).toISOString() }), { mode: 0o600 }); } catch { /* the in-memory flag still holds for this run */ }
    },
    failed() { failures += 1; failedAt = now(); },
    retryIn() {
      if (ready || !failures) return 0;
      return Math.max(0, failedAt + RETRY_MS[Math.min(failures, RETRY_MS.length) - 1] - now());
    },
    isReady: () => ready,
  };
}

module.exports = { shouldPrepare, createSpeechSetup, RETRY_MS, GAP_MS };
